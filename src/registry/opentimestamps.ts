import { ripemd160, sha1 } from "@noble/hashes/legacy.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";
import type {
  ReportedTimestampState,
  TimestampVerificationInput,
  VerifiedTimestamp,
} from "#contract";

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

const HEADER = concatBytes(
  Uint8Array.of(0x00),
  new TextEncoder().encode("OpenTimestamps"),
  Uint8Array.of(0x00, 0x00),
  new TextEncoder().encode("Proof"),
  Uint8Array.of(0x00, 0xbf, 0x89, 0xe2, 0xe8, 0x84, 0xe8, 0x92, 0x94),
);
const MAJOR_VERSION = 1;
const DIGEST_LENGTH = 32;
const NONCE_LENGTH = 16;
const MAX_MSG_LENGTH = 4096;
const MAX_PAYLOAD_LENGTH = 8192;
const MAX_URI_LENGTH = 1000;
const MAX_DEPTH = 256;
const MAX_RESPONSE_LENGTH = 10_000;
const REQUEST_TIMEOUT_MS = 10_000;
const ACCEPT = "application/vnd.opentimestamps.v1";
const URI_PATTERN = /^[A-Za-z0-9._/:-]+$/;

const TAG_ATTESTATION = 0x00;
const TAG_FORK = 0xff;
const OP_TAGS = {
  sha1: 0x02,
  ripemd160: 0x03,
  sha256: 0x08,
  keccak256: 0x67,
  append: 0xf0,
  prepend: 0xf1,
} as const;
const PENDING_TAG = "83dfe30d2ef90c8e";
const BITCOIN_TAG = "0588960d73d71901";

export type OtsOperation =
  | { readonly kind: "sha1" | "ripemd160" | "sha256" | "keccak256" }
  | { readonly kind: "append" | "prepend"; readonly arg: Uint8Array };

export type OtsAttestation =
  | { readonly kind: "pending"; readonly uri: string }
  | { readonly kind: "bitcoin"; readonly height: number }
  | { readonly kind: "unknown"; readonly tag: Uint8Array; readonly payload: Uint8Array };

export interface OtsTimestamp {
  readonly msg: Uint8Array;
  readonly attestations: OtsAttestation[];
  readonly branches: { readonly op: OtsOperation; readonly child: OtsTimestamp }[];
}

/** A detached proof over a SHA-256 digest, the only file hash ogproof produces. */
export interface OtsProof {
  readonly digest: Uint8Array;
  readonly timestamp: OtsTimestamp;
}

export class OtsError extends Error {
  override name = "OtsError";
}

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

export interface BitcoinAttestationInfo {
  readonly height: number;
  /** Block merkle root in the byte order block explorers display. */
  readonly merkleRoot: string;
}

export type OtsStatus =
  | { readonly status: "pending"; readonly calendars: readonly string[] }
  | { readonly status: "confirmed"; readonly bitcoin: readonly BitcoinAttestationInfo[] }
  | { readonly status: "error"; readonly message: string };

export interface BlockHeader {
  readonly hash: string;
  /** Display byte order, as returned by block explorers. */
  readonly merkleRoot: string;
  /** Unix seconds. */
  readonly time: number;
}

export type BlockHeaderLookup = (height: number) => Promise<BlockHeader>;

class Reader {
  #bytes: Uint8Array;
  #pos = 0;

  constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
  }

  byte(): number {
    const value = this.#bytes[this.#pos];
    if (value === undefined) throw new OtsError("Unexpected end of proof");
    this.#pos += 1;
    return value;
  }

  bytes(length: number): Uint8Array {
    if (this.#pos + length > this.#bytes.length) throw new OtsError("Unexpected end of proof");
    const value = this.#bytes.slice(this.#pos, this.#pos + length);
    this.#pos += length;
    return value;
  }

  varuint(): number {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      if (shift > 49) throw new OtsError("Varuint too large");
      const byte = this.byte();
      value += (byte & 0x7f) * 2 ** shift;
      if ((byte & 0x80) === 0) return value;
    }
  }

  varbytes(maxLength: number): Uint8Array {
    const length = this.varuint();
    if (length > maxLength) throw new OtsError(`Field longer than ${maxLength} bytes`);
    return this.bytes(length);
  }

  assertEnd(): void {
    if (this.#pos !== this.#bytes.length) throw new OtsError("Trailing bytes after proof");
  }
}

class Writer {
  #chunks: Uint8Array[] = [];

  byte(value: number): void {
    this.#chunks.push(Uint8Array.of(value));
  }

  bytes(value: Uint8Array): void {
    this.#chunks.push(value);
  }

  varuint(value: number): void {
    if (!Number.isSafeInteger(value) || value < 0) throw new OtsError("Invalid varuint");
    let rest = value;
    while (rest >= 0x80) {
      this.byte((rest % 0x80) | 0x80);
      rest = Math.floor(rest / 0x80);
    }
    this.byte(rest);
  }

  varbytes(value: Uint8Array): void {
    this.varuint(value.length);
    this.bytes(value);
  }

  result(): Uint8Array {
    return concatBytes(...this.#chunks);
  }
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function emptyTimestamp(msg: Uint8Array): OtsTimestamp {
  return { msg, attestations: [], branches: [] };
}

function applyOperation(op: OtsOperation, msg: Uint8Array): Uint8Array {
  let result: Uint8Array;
  switch (op.kind) {
    case "sha1":
      result = sha1(msg);
      break;
    case "ripemd160":
      result = ripemd160(msg);
      break;
    case "sha256":
      result = sha256(msg);
      break;
    case "keccak256":
      result = keccak_256(msg);
      break;
    case "append":
      result = concatBytes(msg, op.arg);
      break;
    case "prepend":
      result = concatBytes(op.arg, msg);
      break;
  }
  if (result.length > MAX_MSG_LENGTH) throw new OtsError("Operation result too long");
  return result;
}

function readOperation(reader: Reader, tag: number): OtsOperation {
  switch (tag) {
    case OP_TAGS.sha1:
      return { kind: "sha1" };
    case OP_TAGS.ripemd160:
      return { kind: "ripemd160" };
    case OP_TAGS.sha256:
      return { kind: "sha256" };
    case OP_TAGS.keccak256:
      return { kind: "keccak256" };
    case OP_TAGS.append:
    case OP_TAGS.prepend: {
      const arg = reader.varbytes(MAX_MSG_LENGTH);
      if (arg.length === 0) throw new OtsError("Empty operation argument");
      return { kind: tag === OP_TAGS.append ? "append" : "prepend", arg };
    }
    default:
      throw new OtsError(`Unsupported operation tag 0x${tag.toString(16).padStart(2, "0")}`);
  }
}

function readAttestation(reader: Reader): OtsAttestation {
  const tag = reader.bytes(8);
  const payload = reader.varbytes(MAX_PAYLOAD_LENGTH);
  const payloadReader = new Reader(payload);
  switch (bytesToHex(tag)) {
    case PENDING_TAG: {
      const uri = new TextDecoder().decode(payloadReader.varbytes(MAX_URI_LENGTH));
      payloadReader.assertEnd();
      if (!URI_PATTERN.test(uri)) throw new OtsError("Invalid calendar URI in attestation");
      return { kind: "pending", uri };
    }
    case BITCOIN_TAG: {
      const height = payloadReader.varuint();
      payloadReader.assertEnd();
      return { kind: "bitcoin", height };
    }
    default:
      return { kind: "unknown", tag, payload };
  }
}

function readTimestamp(reader: Reader, msg: Uint8Array, depth: number): OtsTimestamp {
  if (depth > MAX_DEPTH) throw new OtsError("Proof nested too deeply");
  const node = emptyTimestamp(msg);
  const readItem = (tag: number): void => {
    if (tag === TAG_ATTESTATION) {
      node.attestations.push(readAttestation(reader));
      return;
    }
    const op = readOperation(reader, tag);
    node.branches.push({ op, child: readTimestamp(reader, applyOperation(op, msg), depth + 1) });
  };
  let tag = reader.byte();
  while (tag === TAG_FORK) {
    readItem(reader.byte());
    tag = reader.byte();
  }
  readItem(tag);
  return node;
}

function writeAttestation(writer: Writer, attestation: OtsAttestation): void {
  writer.byte(TAG_ATTESTATION);
  const payload = new Writer();
  switch (attestation.kind) {
    case "pending":
      writer.bytes(hexToBytes(PENDING_TAG));
      payload.varbytes(new TextEncoder().encode(attestation.uri));
      break;
    case "bitcoin":
      writer.bytes(hexToBytes(BITCOIN_TAG));
      payload.varuint(attestation.height);
      break;
    case "unknown":
      writer.bytes(attestation.tag);
      payload.bytes(attestation.payload);
      break;
  }
  writer.varbytes(payload.result());
}

function writeTimestamp(writer: Writer, node: OtsTimestamp): void {
  const items = [
    ...node.attestations.map((attestation) => () => writeAttestation(writer, attestation)),
    ...node.branches.map(({ op, child }) => () => {
      writer.byte(OP_TAGS[op.kind]);
      if (op.kind === "append" || op.kind === "prepend") writer.varbytes(op.arg);
      writeTimestamp(writer, child);
    }),
  ];
  if (items.length === 0) throw new OtsError("Timestamp node without attestations or operations");
  items.forEach((writeItem, index) => {
    if (index < items.length - 1) writer.byte(TAG_FORK);
    writeItem();
  });
}

function sameOperation(a: OtsOperation, b: OtsOperation): boolean {
  if (a.kind !== b.kind) return false;
  if ("arg" in a && "arg" in b) return bytesEqual(a.arg, b.arg);
  return true;
}

function sameAttestation(a: OtsAttestation, b: OtsAttestation): boolean {
  if (a.kind === "pending" && b.kind === "pending") return a.uri === b.uri;
  if (a.kind === "bitcoin" && b.kind === "bitcoin") return a.height === b.height;
  if (a.kind === "unknown" && b.kind === "unknown") {
    return bytesEqual(a.tag, b.tag) && bytesEqual(a.payload, b.payload);
  }
  return false;
}

function mergeTimestamp(target: OtsTimestamp, source: OtsTimestamp): boolean {
  if (!bytesEqual(target.msg, source.msg)) throw new OtsError("Cannot merge different messages");
  let changed = false;
  for (const attestation of source.attestations) {
    if (!target.attestations.some((existing) => sameAttestation(existing, attestation))) {
      target.attestations.push(attestation);
      changed = true;
    }
  }
  for (const branch of source.branches) {
    const existing = target.branches.find(({ op }) => sameOperation(op, branch.op));
    if (existing) {
      changed = mergeTimestamp(existing.child, branch.child) || changed;
    } else {
      target.branches.push(branch);
      changed = true;
    }
  }
  return changed;
}

export function parseOtsProof(bytes: Uint8Array): OtsProof {
  const reader = new Reader(bytes);
  if (!bytesEqual(reader.bytes(HEADER.length), HEADER)) {
    throw new OtsError("Not an OpenTimestamps proof");
  }
  const version = reader.varuint();
  if (version !== MAJOR_VERSION) throw new OtsError(`Unsupported proof version ${version}`);
  if (reader.byte() !== OP_TAGS.sha256) throw new OtsError("Only SHA-256 file digests are supported");
  const digest = reader.bytes(DIGEST_LENGTH);
  const timestamp = readTimestamp(reader, digest, 0);
  reader.assertEnd();
  return { digest, timestamp };
}

export function serializeOtsProof(proof: OtsProof): Uint8Array {
  if (proof.digest.length !== DIGEST_LENGTH) throw new OtsError("Digest must be 32 bytes");
  const writer = new Writer();
  writer.bytes(HEADER);
  writer.varuint(MAJOR_VERSION);
  writer.byte(OP_TAGS.sha256);
  writer.bytes(proof.digest);
  writeTimestamp(writer, proof.timestamp);
  return writer.result();
}

async function readCalendarTimestamp(response: Response, msg: Uint8Array): Promise<OtsTimestamp> {
  const body = new Uint8Array(await response.arrayBuffer());
  if (body.length > MAX_RESPONSE_LENGTH) throw new OtsError("Calendar response too long");
  const reader = new Reader(body);
  const timestamp = readTimestamp(reader, msg, 0);
  reader.assertEnd();
  return timestamp;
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

function collectStatus(
  node: OtsTimestamp,
  pending: Set<string>,
  bitcoin: BitcoinAttestationInfo[],
): void {
  for (const attestation of node.attestations) {
    if (attestation.kind === "pending") pending.add(attestation.uri);
    if (attestation.kind === "bitcoin") {
      if (node.msg.length !== DIGEST_LENGTH) throw new OtsError("Bitcoin attestation on a non-32-byte message");
      bitcoin.push({ height: attestation.height, merkleRoot: bytesToHex(node.msg.slice().reverse()) });
    }
  }
  for (const { child } of node.branches) collectStatus(child, pending, bitcoin);
}

/** Reads the attestations in a proof. Confirmed here means claimed, not checked against the chain. */
export function inspectOtsProof(bytes: Uint8Array, expectedDigest?: Uint8Array): OtsStatus {
  try {
    const proof = parseOtsProof(bytes);
    if (expectedDigest && !bytesEqual(proof.digest, expectedDigest)) {
      return { status: "error", message: "Proof digest does not match the expected digest" };
    }
    const pending = new Set<string>();
    const bitcoin: BitcoinAttestationInfo[] = [];
    collectStatus(proof.timestamp, pending, bitcoin);
    if (bitcoin.length > 0) {
      return { status: "confirmed", bitcoin: bitcoin.sort((a, b) => a.height - b.height) };
    }
    if (pending.size > 0) return { status: "pending", calendars: [...pending] };
    return { status: "error", message: "Proof has no supported attestations" };
  } catch (error) {
    if (error instanceof OtsError) return { status: "error", message: error.message };
    throw error;
  }
}

export function toReportedTimestampState(status: OtsStatus): ReportedTimestampState {
  return status.status === "error" ? status : { status: status.status };
}

export function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function decodeBase64Url(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new OtsError("Invalid base64url");
  const padded = text.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - (text.length % 4)) % 4);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new OtsError("Invalid base64url");
  }
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  if (encodeBase64Url(bytes) !== text) throw new OtsError("Non-canonical base64url");
  return bytes;
}

/** Builds the contract's verifyTimestamp: each claimed block is checked against a header source. */
export function createTimestampVerifier(
  lookup: BlockHeaderLookup,
): (input: TimestampVerificationInput) => Promise<VerifiedTimestamp> {
  return async ({ evidence, expectedDigest }) => {
    let status: OtsStatus;
    try {
      status = inspectOtsProof(decodeBase64Url(evidence.proof), hexToBytes(expectedDigest));
    } catch (error) {
      return { status: "error", message: error instanceof Error ? error.message : String(error) };
    }
    if (status.status === "pending") return { status: "pending" };
    if (status.status === "error") return status;

    const [earliest] = status.bitcoin;
    if (!earliest) return { status: "error", message: "Proof has no Bitcoin attestation" };
    let header: BlockHeader;
    try {
      header = await lookup(earliest.height);
    } catch {
      return { status: "not_checked", reason: "verification_unavailable" };
    }
    if (header.merkleRoot.toLowerCase() !== earliest.merkleRoot) {
      return { status: "error", message: `Merkle root mismatch at block ${earliest.height}` };
    }
    return {
      status: "confirmed",
      blockHeight: earliest.height,
      blockHash: header.hash.toLowerCase(),
      blockTime: new Date(header.time * 1000).toISOString(),
    };
  };
}
