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
import { type RateLimit, RateLimiter } from "./rate-limit.ts";
import { serveStatic } from "./static.ts";
import type { ManifestStore } from "./store.ts";

export type StampFunction = (digest: Uint8Array) => Promise<Uint8Array>;
export type UpgradeFunction = (proof: Uint8Array) => Promise<Uint8Array>;

export interface ServerOptions {
  readonly store: ManifestStore;
  readonly stamp?: StampFunction;
  readonly now?: () => Date;
  readonly maxBodyBytes?: number;
  readonly rateLimits?: { readonly register?: RateLimit; readonly search?: RateLimit };
  /** Built website served for every GET outside the API; the API alone when absent. */
  readonly staticDir?: string;
  /** Identifies the client for rate limiting; defaults to the socket's remote address. */
  readonly clientKey?: (request: IncomingMessage) => string;
}

const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;
export const DEFAULT_RATE_LIMITS = {
  register: { limit: 30, windowMs: 60_000 },
  search: { limit: 120, windowMs: 60_000 },
} as const satisfies Record<string, RateLimit>;
/** Minimum wait before stamping a record without proof again, on resubmission or in the periodic run. */
export const STAMP_RETRY_DELAY_MS = 60 * 1000;
/** Stored while the first stamp request runs; the contract has no state for it, and it is not evidence. */
export const STAMP_IN_PROGRESS: ReportedTimestampState = { status: "error", message: "Timestamp request in progress" };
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
    const timestamp = toReportedTimestampState(inspectOtsProof(proof, hexToBytes(registrationId)));
    // An unusable proof is dropped so the record stays eligible for another stamping attempt.
    return { proof: timestamp.status === "error" ? null : proof, timestamp };
  } catch (error) {
    return { proof: null, timestamp: { status: "error", message: error instanceof Error ? error.message : String(error) } };
  }
}

/**
 * Stamps again records without proof whose last attempt is at least STAMP_RETRY_DELAY_MS old:
 * all of them, or only the given one. Returns how many now have a proof.
 */
export async function retryMissingTimestamps(
  store: ManifestStore,
  stamp: StampFunction = defaultStamp,
  now: () => Date = () => new Date(),
  registrationId?: string,
): Promise<number> {
  const dueBefore = (at: Date): string => new Date(at.getTime() - STAMP_RETRY_DELAY_MS).toISOString();
  const ids = registrationId === undefined ? store.dueStampRetries(dueBefore(now())) : [registrationId];
  let stamped = 0;
  for (const id of ids) {
    const current = now();
    if (!store.claimStampRetry(id, current.toISOString(), dueBefore(current))) continue;
    const { proof, timestamp } = await timestampFor(id, stamp);
    store.saveStampResult(id, proof, timestamp);
    if (proof !== null) stamped += 1;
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
    const receivedAt = now().toISOString();
    const record = { manifest, receivedAt, proof: null, timestamp: STAMP_IN_PROGRESS, lastStampAttempt: receivedAt };
    if (store.insert(record)) {
      const { proof, timestamp } = await timestampFor(manifest.registrationId, stamp);
      store.saveStampResult(manifest.registrationId, proof, timestamp);
      const receipt: RegistrationReceipt = {
        status: "registered",
        registrationId: manifest.registrationId,
        disposition: "created",
        receivedAt,
        reportedTimestamp: store.get(manifest.registrationId)?.timestamp ?? timestamp,
      };
      send(response, 201, { ok: true, value: receipt });
      return;
    }
  }
  let stored = existing ?? store.get(manifest.registrationId);
  if (!stored) throw new Error("Record vanished after a conflicting insert");
  if (stored.proof === null) {
    await retryMissingTimestamps(store, stamp, now, manifest.registrationId);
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
  const registerLimiter = new RateLimiter(options.rateLimits?.register ?? DEFAULT_RATE_LIMITS.register);
  const searchLimiter = new RateLimiter(options.rateLimits?.search ?? DEFAULT_RATE_LIMITS.search);
  const clientKey = options.clientKey ?? ((request: IncomingMessage) => request.socket.remoteAddress ?? "unknown");
  const enforce = (limiter: RateLimiter, request: IncomingMessage, response: ServerResponse, code: ErrorCode): void => {
    const retryAfter = limiter.take(clientKey(request), (options.now?.() ?? new Date()).getTime());
    if (retryAfter > 0) {
      response.setHeader("Retry-After", String(retryAfter));
      throw new HttpError(429, code, `Too many requests; retry in ${retryAfter} s`);
    }
  };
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
        enforce(registerLimiter, request, response, "registration_rejected");
        await register(request, response, options);
      } else if (path === "/search" && request.method === "GET") {
        enforce(searchLimiter, request, response, "invalid_response");
        search(url, response, options.store);
      } else if (path === "/health" && request.method === "GET") {
        send(response, 200, { ok: true });
      } else if (
        options.staticDir !== undefined &&
        (request.method === "GET" || request.method === "HEAD") &&
        !url.pathname.startsWith("/api/")
      ) {
        const outcome = await serveStatic(options.staticDir, url.pathname, request.method, response);
        if (outcome === "bad_request") throw new HttpError(400, "invalid_response", "Malformed path");
        if (outcome === "not_found") {
          sendError(response, 404, { code: "invalid_response", message: `No file at ${url.pathname}` });
        }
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
    if (upgraded === proof) continue;
    const state = toReportedTimestampState(inspectOtsProof(upgraded, hexToBytes(registrationId)));
    if (state.status === "error") {
      console.error(`Discarding unusable upgrade for ${registrationId}: ${state.message}`);
      continue;
    }
    if (store.replacePendingProof(registrationId, proof, upgraded, state) && state.status === "confirmed") {
      changed += 1;
    }
  }
  return changed;
}
