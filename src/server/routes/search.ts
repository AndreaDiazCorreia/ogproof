import type { ServerResponse } from "node:http";
import type { SearchCandidate, SearchResponse } from "#contract";
import { encodeBase64Url } from "#registry";
import { HttpError, send } from "../http.ts";
import type { ManifestStore } from "../store.ts";

const MAX_LIMIT = 20;
const SEARCH_PARAMS = ["globalHash", "profileId", "profileVersion", "gridSize", "maxDistance", "limit"] as const;
const HASH64_PATTERN = /^[0-9a-f]{16}$/;
const DECIMAL_PATTERN = /^(0|[1-9][0-9]{0,8})$/;

/**
 * GET /search. Returns candidates by global distance under the given profile. The
 * index is untrusted: it never decides whether something matches.
 */
export function search(url: URL, response: ServerResponse, store: ManifestStore): void {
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

  // The API caps the list at 20, even when an entire profile is eligible.
  const nearest: { registrationId: string; distance: number }[] = [];
  let truncated = false;
  for (const { registrationId, globalHash: hash } of store.iterateEntries(profileId, profileVersion, gridSize)) {
    const distance = hamming(hash, globalHash);
    if (distance > maxDistance) continue;
    const position = nearest.findIndex(
      (other) => distance < other.distance || (distance === other.distance && registrationId < other.registrationId),
    );
    if (position < 0) nearest.push({ registrationId, distance });
    else nearest.splice(position, 0, { registrationId, distance });
    if (nearest.length > limit) {
      nearest.pop();
      truncated = true;
    }
  }

  const candidates: SearchCandidate[] = nearest.map((entry) => {
    const record = store.get(entry.registrationId);
    if (!record) throw new Error(`Record ${entry.registrationId} disappeared during search`);
    return {
      manifest: record.manifest,
      ...(record.proof ? { timestampEvidence: { format: "opentimestamps", proof: encodeBase64Url(record.proof) } } : {}),
      reportedGlobalDistance: entry.distance,
    };
  });
  const value: SearchResponse = { candidates, truncated };
  send(response, 200, { ok: true, value });
}

function readInteger(params: URLSearchParams, name: string, min: number, max: number): number {
  const text = params.get(name) ?? "";
  const value = DECIMAL_PATTERN.test(text) ? Number(text) : Number.NaN;
  if (!(value >= min && value <= max)) {
    throw new HttpError(400, "invalid_fingerprint", `${name} must be an integer in [${min}, ${max}]`);
  }
  return value;
}

/**
 * Bits that differ between two 64-bit hashes in hex. The same as the engine's
 * hammingDistance, repeated because the server never imports the engine; both
 * are tested against the same vectors.
 */
export function hamming(a: string, b: string): number {
  let bits = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let distance = 0;
  for (; bits > 0n; bits &= bits - 1n) distance++;
  return distance;
}
