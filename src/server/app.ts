import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import { hexToBytes } from "@noble/hashes/utils.js";
import type {
  ContractError,
  ErrorCode,
  RegistrationReceipt,
  ReportedTimestampState,
  SearchCandidate,
  SearchResponse,
} from "#contract";
import {
  checkManifestIntegrity,
  encodeBase64Url,
  inspectOtsProof,
  parseJsonStrict,
  stampDigest,
  toReportedTimestampState,
  upgradeOtsProof,
} from "#registry";
import type { ManifestStore } from "./store.ts";

export type StampFunction = (digest: Uint8Array) => Promise<Uint8Array>;
export type UpgradeFunction = (proof: Uint8Array) => Promise<Uint8Array>;

export interface ServerOptions {
  readonly store: ManifestStore;
  readonly stamp?: StampFunction;
  readonly now?: () => Date;
  readonly maxBodyBytes?: number;
}

const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;
/** Minimum wait before stamping a record without proof again, on resubmission or in the periodic run. */
export const STAMP_RETRY_DELAY_MS = 60 * 1000;
const MAX_LIMIT = 20;
const SEARCH_PARAMS = ["globalHash", "profileId", "profileVersion", "gridSize", "maxDistance", "limit"] as const;
const HASH64_PATTERN = /^[0-9a-f]{16}$/;
const DECIMAL_PATTERN = /^(0|[1-9][0-9]{0,8})$/;

const defaultStamp: StampFunction = async (digest) => (await stampDigest(digest)).proof;

class HttpError extends Error {
  readonly status: number;
  readonly code: ErrorCode;

  constructor(status: number, code: ErrorCode, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function sendError(response: ServerResponse, status: number, error: ContractError): void {
  send(response, status, { ok: false, error });
}

async function readBody(request: IncomingMessage, maxBytes: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes) throw new HttpError(413, "registration_rejected", `Body exceeds ${maxBytes} bytes`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function hamming(a: string, b: string): number {
  let diff = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let count = 0;
  while (diff > 0n) {
    count += Number(diff & 1n);
    diff >>= 1n;
  }
  return count;
}

async function timestampFor(
  registrationId: string,
  stamp: StampFunction,
): Promise<{ proof: Uint8Array | null; timestamp: ReportedTimestampState }> {
  try {
    const proof = await stamp(hexToBytes(registrationId));
    return { proof, timestamp: toReportedTimestampState(inspectOtsProof(proof, hexToBytes(registrationId))) };
  } catch (error) {
    return { proof: null, timestamp: { status: "error", message: error instanceof Error ? error.message : String(error) } };
  }
}

function retryDue(lastAttempt: string, now: Date): boolean {
  return now.getTime() - Date.parse(lastAttempt) >= STAMP_RETRY_DELAY_MS;
}

async function retryStamp(
  store: ManifestStore,
  registrationId: string,
  stamp: StampFunction,
  now: () => Date,
): Promise<ReportedTimestampState> {
  const { proof, timestamp } = await timestampFor(registrationId, stamp);
  store.saveStampAttempt(registrationId, proof, timestamp, now().toISOString());
  return timestamp;
}

/** Stamps again every record whose earlier stamping failed; returns how many now have a proof. */
export async function retryMissingTimestamps(
  store: ManifestStore,
  stamp: StampFunction = defaultStamp,
  now: () => Date = () => new Date(),
): Promise<number> {
  const before = new Date(now().getTime() - STAMP_RETRY_DELAY_MS).toISOString();
  let stamped = 0;
  for (const registrationId of store.unstampedBefore(before)) {
    const timestamp = await retryStamp(store, registrationId, stamp, now);
    if (timestamp.status !== "error") stamped += 1;
  }
  return stamped;
}

async function register(request: IncomingMessage, response: ServerResponse, options: ServerOptions): Promise<void> {
  const body = await readBody(request, options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES);
  let parsed: unknown;
  try {
    parsed = parseJsonStrict(body);
  } catch (error) {
    throw new HttpError(400, "invalid_manifest", `Body is not valid JSON: ${(error as Error).message}`);
  }
  const checked = checkManifestIntegrity(parsed);
  if (!checked.ok) {
    sendError(response, 400, checked.error);
    return;
  }
  const manifest = checked.value;
  const { store } = options;

  const stamp = options.stamp ?? defaultStamp;
  const now = options.now ?? (() => new Date());
  const existing = store.get(manifest.registrationId);
  if (!existing) {
    const { proof, timestamp } = await timestampFor(manifest.registrationId, stamp);
    const receivedAt = now().toISOString();
    if (store.insert({ manifest, receivedAt, proof, timestamp, lastStampAttempt: receivedAt })) {
      const receipt: RegistrationReceipt = {
        status: "registered",
        registrationId: manifest.registrationId,
        disposition: "created",
        receivedAt,
        reportedTimestamp: timestamp,
      };
      send(response, 201, { ok: true, value: receipt });
      return;
    }
  }
  let stored = existing ?? store.get(manifest.registrationId);
  if (!stored) throw new Error("Record vanished after a conflicting insert");
  if (stored.proof === null && retryDue(stored.lastStampAttempt, now())) {
    await retryStamp(store, manifest.registrationId, stamp, now);
    stored = store.get(manifest.registrationId) ?? stored;
  }
  const receipt: RegistrationReceipt = {
    status: "registered",
    registrationId: manifest.registrationId,
    disposition: "already_exists",
    receivedAt: stored.receivedAt,
    reportedTimestamp: stored.timestamp,
  };
  send(response, 200, { ok: true, value: receipt });
}

function readInteger(params: URLSearchParams, name: string, min: number, max: number): number {
  const text = params.get(name) ?? "";
  const value = DECIMAL_PATTERN.test(text) ? Number(text) : Number.NaN;
  if (!(value >= min && value <= max)) {
    throw new HttpError(400, "invalid_fingerprint", `${name} must be an integer in [${min}, ${max}]`);
  }
  return value;
}

function search(url: URL, response: ServerResponse, store: ManifestStore): void {
  const params = url.searchParams;
  for (const name of new Set(params.keys())) {
    if (!(SEARCH_PARAMS as readonly string[]).includes(name)) {
      throw new HttpError(400, "invalid_fingerprint", `Unexpected query parameter "${name}"`);
    }
  }
  for (const name of SEARCH_PARAMS) {
    if (params.getAll(name).length !== 1) {
      throw new HttpError(400, "invalid_fingerprint", `Query parameter "${name}" must appear exactly once`);
    }
  }
  const globalHash = params.get("globalHash") ?? "";
  if (!HASH64_PATTERN.test(globalHash)) {
    throw new HttpError(400, "invalid_fingerprint", "globalHash must be 16 lowercase hex characters");
  }
  const profileId = params.get("profileId") ?? "";
  if (profileId.length === 0 || profileId.length > 100) {
    throw new HttpError(400, "unsupported_profile", "profileId must be 1 to 100 characters");
  }
  const profileVersion = readInteger(params, "profileVersion", 1, 1_000_000);
  const gridSize = readInteger(params, "gridSize", 4, 16);
  if (gridSize !== 4 && gridSize !== 8 && gridSize !== 16) {
    throw new HttpError(400, "unsupported_profile", "gridSize must be 4, 8 or 16");
  }
  const maxDistance = readInteger(params, "maxDistance", 0, 64);
  const limit = readInteger(params, "limit", 1, MAX_LIMIT);

  const eligible = store
    .entries(profileId, profileVersion, gridSize)
    .map((entry) => ({ ...entry, distance: hamming(entry.globalHash, globalHash) }))
    .filter((entry) => entry.distance <= maxDistance)
    .sort((a, b) => a.distance - b.distance || (a.registrationId < b.registrationId ? -1 : 1));

  const candidates: SearchCandidate[] = eligible.slice(0, limit).map((entry) => {
    const record = store.get(entry.registrationId);
    if (!record) throw new Error(`Record ${entry.registrationId} disappeared during search`);
    return {
      manifest: record.manifest,
      ...(record.proof ? { timestampEvidence: { format: "opentimestamps", proof: encodeBase64Url(record.proof) } } : {}),
      reportedGlobalDistance: entry.distance,
    };
  });
  const value: SearchResponse = { candidates, truncated: eligible.length > limit };
  send(response, 200, { ok: true, value });
}

/** Routes are served both at the root and under /api, which the Vite dev proxy forwards unchanged. */
export function createRequestListener(options: ServerOptions): RequestListener {
  return (request, response) => {
    response.setHeader("Access-Control-Allow-Origin", "*");
    const handle = async (): Promise<void> => {
      let url: URL;
      try {
        url = new URL(request.url ?? "/", "http://localhost");
      } catch {
        throw new HttpError(400, "invalid_response", "Malformed request URL");
      }
      const path = url.pathname.replace(/^\/api(?=\/)/, "");
      if (request.method === "OPTIONS") {
        response.writeHead(204, {
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Max-Age": "600",
        });
        response.end();
      } else if (path === "/manifests" && request.method === "POST") {
        await register(request, response, options);
      } else if (path === "/search" && request.method === "GET") {
        search(url, response, options.store);
      } else if (path === "/health" && request.method === "GET") {
        send(response, 200, { ok: true });
      } else {
        sendError(response, 404, { code: "invalid_response", message: `No route for ${request.method} ${path}` });
      }
    };
    handle().catch((error: unknown) => {
      if (error instanceof HttpError) {
        sendError(response, error.status, { code: error.code, message: error.message });
        return;
      }
      console.error("Unhandled server error:", error);
      if (!response.headersSent) sendError(response, 500, { code: "invalid_response", message: "Internal server error" });
      else response.end();
    });
  };
}

const defaultUpgrade: UpgradeFunction = async (proof) => (await upgradeOtsProof(proof)).proof;

/** Asks calendars for Bitcoin attestations of every pending proof; returns how many changed state. */
export async function upgradePendingTimestamps(
  store: ManifestStore,
  upgrade: UpgradeFunction = defaultUpgrade,
): Promise<number> {
  let changed = 0;
  for (const { registrationId, proof } of store.pendingProofs()) {
    let upgraded: Uint8Array;
    try {
      upgraded = await upgrade(proof);
    } catch (error) {
      console.error(`Timestamp upgrade failed for ${registrationId}:`, error);
      continue;
    }
    const state = toReportedTimestampState(inspectOtsProof(upgraded, hexToBytes(registrationId)));
    if (state.status !== "pending") {
      store.updateTimestamp(registrationId, upgraded, state);
      changed += 1;
    } else if (upgraded !== proof) {
      store.updateTimestamp(registrationId, upgraded, state);
    }
  }
  return changed;
}
