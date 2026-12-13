import type { IncomingMessage, ServerResponse } from "node:http";
import type { RegistrationReceipt } from "#contract";
import { checkManifestIntegrity, parseJsonStrict } from "#registry";
import { HttpError, readBody, send, sendError } from "../http.ts";
import type { ManifestStore } from "../store.ts";
import { defaultStamp, retryMissingTimestamps, STAMP_IN_PROGRESS, timestampFor } from "../timestamps.ts";
import type { StampFunction } from "../timestamps.ts";

const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;

export interface RegisterOptions {
  readonly store: ManifestStore;
  readonly stamp?: StampFunction;
  readonly now?: () => Date;
  readonly maxBodyBytes?: number;
}

/**
 * POST /manifests. A manifest that passes the integrity check is stored once and
 * stamped; sending it again returns the stored record and retries a missing stamp.
 */
export async function register(request: IncomingMessage, response: ServerResponse, options: RegisterOptions): Promise<void> {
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
