// The two index server routes. Responses are untrusted: only their shape is
// checked here, and search records still need local verification.
import type {
  ContractError,
  ErrorCode,
  Manifest,
  RegistrationReceipt,
  ReportedTimestampState,
  Result,
  SearchQuery,
} from "#contract";
import { parseJsonStrict } from "#registry";

export const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
/** Longer than the 10 seconds the server may spend asking calendars to stamp. */
export const REQUEST_TIMEOUT_MS = 20_000;
const MAX_MESSAGE_LENGTH = 300;
const UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const ERROR_CODES: Record<ErrorCode, true> = {
  invalid_image: true,
  unsupported_image_format: true,
  invalid_fingerprint: true,
  unsupported_format: true,
  unsupported_profile: true,
  unsupported_policy: true,
  invalid_manifest: true,
  merkle_mismatch: true,
  invalid_signature: true,
  id_mismatch: true,
  signing_failed: true,
  network_error: true,
  registration_rejected: true,
  invalid_response: true,
};

export interface SearchResults {
  /** Unchecked records, at most the requested limit. */
  readonly candidates: readonly unknown[];
  readonly truncated: boolean;
}

export interface IndexClient {
  readonly register: (manifest: Manifest) => Promise<Result<RegistrationReceipt>>;
  readonly search: (query: SearchQuery) => Promise<Result<SearchResults>>;
}

export interface IndexClientOptions {
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  /** Same origin by default. Set only by tests; the page never takes it from a user. */
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
}

interface Answer {
  readonly status: number;
  readonly value: unknown;
}

export function createIndexClient({
  fetch,
  baseUrl = "/api",
  timeoutMs = REQUEST_TIMEOUT_MS,
}: IndexClientOptions): IndexClient {
  /** Sends one request and unwraps the `Result` envelope. */
  async function exchange(path: string, init: RequestInit): Promise<Result<Answer>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let status: number;
    let bytes: Uint8Array | null;
    try {
      const response = await fetch(`${baseUrl}${path}`, {
        ...init,
        signal: controller.signal,
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
      });
      status = response.status;
      bytes = await readCapped(response);
    } catch {
      return failure(
        "network_error",
        controller.signal.aborted
          ? "The index server did not answer in time."
          : "The index server could not be reached.",
      );
    } finally {
      clearTimeout(timer);
    }
    if (bytes === null) return unusable("The answer from the index server is too large.");

    const problem = `The index server gave an unusable answer (HTTP ${status}). Check that it is running.`;
    let body: unknown;
    try {
      body = parseJsonStrict(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    } catch {
      return unusable(problem);
    }
    if (hasKeys(body, ["ok", "value"]) && body["ok"] === true && status >= 200 && status < 300) {
      return { ok: true, value: { status, value: body["value"] } };
    }
    if (hasKeys(body, ["ok", "error"]) && body["ok"] === false && status >= 400) {
      const error = readError(body["error"]);
      if (error) return { ok: false, error };
    }
    return unusable(problem);
  }

  return {
    async register(manifest) {
      const answer = await exchange("/manifests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(manifest),
      });
      return answer.ok ? readReceipt(answer.value, manifest.registrationId) : answer;
    },
    async search(query) {
      const parameters = new URLSearchParams({
        globalHash: query.globalHash,
        profileId: query.profileId,
        profileVersion: String(query.profileVersion),
        gridSize: String(query.gridSize),
        maxDistance: String(query.maxDistance),
        limit: String(query.limit),
      });
      const answer = await exchange(`/search?${parameters}`, { method: "GET" });
      if (!answer.ok) return answer;
      const { status, value } = answer.value;
      if (
        status !== 200 ||
        !hasKeys(value, ["candidates", "truncated"]) ||
        !Array.isArray(value["candidates"]) ||
        value["candidates"].length > query.limit ||
        typeof value["truncated"] !== "boolean"
      ) {
        return unusable("The index server sent a malformed search result.");
      }
      return { ok: true, value: { candidates: value["candidates"], truncated: value["truncated"] } };
    },
  };
}

function readReceipt({ status, value }: Answer, registrationId: string): Result<RegistrationReceipt> {
  const malformed = () => unusable("The index server sent a malformed acknowledgment.");
  if (!hasKeys(value, ["status", "registrationId", "disposition", "receivedAt", "reportedTimestamp"])) {
    return malformed();
  }
  if (value["registrationId"] !== registrationId) {
    return unusable("The acknowledgment names a different registration ID.");
  }
  const disposition = status === 201 ? "created" : status === 200 ? "already_exists" : null;
  const receivedAt = value["receivedAt"];
  const reportedTimestamp = readReportedTimestamp(value["reportedTimestamp"]);
  if (
    value["status"] !== "registered" ||
    disposition === null ||
    value["disposition"] !== disposition ||
    !isUtcTimestamp(receivedAt) ||
    reportedTimestamp === null
  ) {
    return malformed();
  }
  return {
    ok: true,
    value: { status: "registered", registrationId, disposition, receivedAt, reportedTimestamp },
  };
}

function readReportedTimestamp(value: unknown): ReportedTimestampState | null {
  if (hasKeys(value, ["status"])) {
    const status = value["status"];
    return status === "pending" || status === "confirmed" ? { status } : null;
  }
  return hasKeys(value, ["status", "message"]) &&
    value["status"] === "error" &&
    typeof value["message"] === "string"
    ? { status: "error", message: value["message"].slice(0, MAX_MESSAGE_LENGTH) }
    : null;
}

function readError(value: unknown): ContractError | null {
  if (!hasKeys(value, ["code", "message"])) return null;
  const { code, message } = value;
  return typeof code === "string" && Object.hasOwn(ERROR_CODES, code) && typeof message === "string"
    ? { code: code as ErrorCode, message: message.slice(0, MAX_MESSAGE_LENGTH) }
    : null;
}

/** Null when the body is over the cap, so no larger body is ever held. */
export async function readCapped(response: Response, maxBytes = MAX_RESPONSE_BYTES): Promise<Uint8Array | null> {
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      void reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

function hasKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function isUtcTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || !UTC_PATTERN.test(value)) return false;
  const time = new Date(value);
  return !Number.isNaN(time.getTime()) && time.toISOString() === value;
}

function failure(code: ErrorCode, message: string): Result<never> {
  return { ok: false, error: { code, message } };
}

const unusable = (message: string) => failure("invalid_response", message);
