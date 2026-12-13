// OpenTimestamps work for stored records: the first stamp, retries after a
// failure, and upgrades of pending proofs to Bitcoin attestations.
import { hexToBytes } from "@noble/hashes/utils.js";
import type { ReportedTimestampState } from "#contract";
import { inspectOtsProof, stampDigest, toReportedTimestampState, upgradeOtsProof } from "#registry";
import type { ManifestStore } from "./store.ts";

export type StampFunction = (digest: Uint8Array) => Promise<Uint8Array>;
export type UpgradeFunction = (proof: Uint8Array) => Promise<Uint8Array>;

/** Minimum wait before stamping a record without proof again, on resubmission or in the periodic run. */
export const STAMP_RETRY_DELAY_MS = 60 * 1000;
/** Stored while the first stamp request runs; the contract has no state for it, and it is not evidence. */
export const STAMP_IN_PROGRESS: ReportedTimestampState = { status: "error", message: "Timestamp request in progress" };

export const defaultStamp: StampFunction = async (digest) => (await stampDigest(digest)).proof;
const defaultUpgrade: UpgradeFunction = async (proof) => (await upgradeOtsProof(proof)).proof;

export async function timestampFor(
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
