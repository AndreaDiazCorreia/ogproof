// The OpenTimestamps calendar client: submitting a digest and asking for
// completed proofs. A random nonce keeps the digest private from calendars.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes } from "@noble/hashes/utils.js";
import {
  DIGEST_LENGTH,
  emptyTimestamp,
  mergeTimestamp,
  OtsError,
  parseOtsProof,
  parseTimestamp,
  serializeOtsProof,
} from "./format.ts";
import type { OtsTimestamp } from "./format.ts";

export const DEFAULT_CALENDARS: readonly string[] = [
  "https://a.pool.opentimestamps.org",
  "https://b.pool.opentimestamps.org",
  "https://a.pool.eternitywall.com",
  "https://ots.btc.catallaxy.com",
];

/** Hosts named in pending attestations by the default calendars. */
export const DEFAULT_UPGRADE_CALENDARS: readonly string[] = [
  "https://alice.btc.calendar.opentimestamps.org",
  "https://bob.btc.calendar.opentimestamps.org",
  "https://finney.calendar.eternitywall.com",
  "https://btc.calendar.catallaxy.com",
];

const NONCE_LENGTH = 16;
const MAX_RESPONSE_LENGTH = 10_000;
const REQUEST_TIMEOUT_MS = 10_000;
const ACCEPT = "application/vnd.opentimestamps.v1";

export interface StampOptions {
  readonly calendars?: readonly string[];
  readonly fetch?: typeof fetch;
  /** Fixed only in tests; a random nonce keeps the digest private from calendars. */
  readonly nonce?: Uint8Array;
}

export interface StampResult {
  readonly proof: Uint8Array;
  readonly accepted: readonly string[];
  readonly rejected: readonly { readonly calendar: string; readonly message: string }[];
}

export interface UpgradeOptions {
  /** Pending attestations naming any other calendar are left untouched. */
  readonly calendars?: readonly string[];
  readonly fetch?: typeof fetch;
}

export interface UpgradeResult {
  readonly proof: Uint8Array;
  readonly changed: boolean;
}

async function readCalendarTimestamp(response: Response, msg: Uint8Array): Promise<OtsTimestamp> {
  const body = new Uint8Array(await response.arrayBuffer());
  if (body.length > MAX_RESPONSE_LENGTH) throw new OtsError("Calendar response too long");
  return parseTimestamp(body, msg);
}

async function submitToCalendar(
  calendar: string,
  msg: Uint8Array,
  fetchFn: typeof fetch,
): Promise<OtsTimestamp> {
  const response = await fetchFn(`${calendar}/digest`, {
    method: "POST",
    headers: { Accept: ACCEPT },
    body: new Uint8Array(msg),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new OtsError(`HTTP ${response.status}`);
  return readCalendarTimestamp(response, msg);
}

export async function stampDigest(digest: Uint8Array, options: StampOptions = {}): Promise<StampResult> {
  if (digest.length !== DIGEST_LENGTH) throw new OtsError("Digest must be 32 bytes");
  const calendars = options.calendars ?? DEFAULT_CALENDARS;
  const fetchFn = options.fetch ?? fetch;
  const nonce = options.nonce ?? crypto.getRandomValues(new Uint8Array(NONCE_LENGTH));
  const withNonce = concatBytes(digest, nonce);
  const tip = emptyTimestamp(sha256(withNonce));

  const outcomes = await Promise.allSettled(
    calendars.map((calendar) => submitToCalendar(calendar, tip.msg, fetchFn)),
  );
  const accepted: string[] = [];
  const rejected: { calendar: string; message: string }[] = [];
  outcomes.forEach((outcome, index) => {
    const calendar = calendars[index] as string;
    if (outcome.status === "fulfilled") {
      mergeTimestamp(tip, outcome.value);
      accepted.push(calendar);
    } else {
      const reason: unknown = outcome.reason;
      rejected.push({ calendar, message: reason instanceof Error ? reason.message : String(reason) });
    }
  });
  if (accepted.length === 0) {
    const detail = rejected.map(({ calendar, message }) => `${calendar}: ${message}`).join("; ");
    throw new OtsError(`No calendar accepted the digest (${detail})`);
  }

  const timestamp: OtsTimestamp = {
    msg: digest,
    attestations: [],
    branches: [
      {
        op: { kind: "append", arg: nonce },
        child: { msg: withNonce, attestations: [], branches: [{ op: { kind: "sha256" }, child: tip }] },
      },
    ],
  };
  return { proof: serializeOtsProof({ digest, timestamp }), accepted, rejected };
}

function collectPending(node: OtsTimestamp, found: { node: OtsTimestamp; uri: string }[]): void {
  for (const attestation of node.attestations) {
    if (attestation.kind === "pending") found.push({ node, uri: attestation.uri });
  }
  for (const { child } of node.branches) collectPending(child, found);
}

/** Asks calendars for completed proofs. A calendar that does not answer leaves its branch pending. */
export async function upgradeOtsProof(bytes: Uint8Array, options: UpgradeOptions = {}): Promise<UpgradeResult> {
  const allowed = new Set(options.calendars ?? DEFAULT_UPGRADE_CALENDARS);
  const fetchFn = options.fetch ?? fetch;
  const proof = parseOtsProof(bytes);
  const pending: { node: OtsTimestamp; uri: string }[] = [];
  collectPending(proof.timestamp, pending);

  let changed = false;
  for (const { node, uri } of pending) {
    if (!allowed.has(uri)) continue;
    const response = await fetchFn(`${uri}/timestamp/${bytesToHex(node.msg)}`, {
      headers: { Accept: ACCEPT },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status === 404) continue;
    if (!response.ok) throw new OtsError(`${uri}: HTTP ${response.status}`);
    changed = mergeTimestamp(node, await readCalendarTimestamp(response, node.msg)) || changed;
  }
  return { proof: changed ? serializeOtsProof(proof) : bytes, changed };
}
