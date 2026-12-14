// Turns untrusted search records into locally verified candidates. Passing here
// means a candidate can be compared, not that it is the right reference.
import type { FingerprintSet, SearchQuery, TimestampEvidence } from "#contract";
import { measureGlobalDistance } from "#engine";
import { verifyManifest } from "#registry";
import { APP_CONTEXT, APP_POLICY, type SearchCutoff } from "../config/app-config.ts";
import { MAX_BUNDLE_BYTES, serializeBundle, toVerifiedBundle } from "./bundle.ts";
import type { VerifiedBundle } from "./bundle.ts";

export const SEARCH_LIMIT = 20;

export interface Candidate {
  readonly bundle: VerifiedBundle;
  /** The download content: the verified manifest and any proof the server attached. */
  readonly bundleText: string;
  /** Computed here. The distance the server reports is never used. */
  readonly globalDistance: number;
}

export interface CheckedCandidates {
  /** Nearest first, then by registration ID, whatever order the server used. */
  readonly candidates: readonly Candidate[];
  /** One reason for each record that was left out. */
  readonly rejected: readonly string[];
}

/** Only the global hash and the configuration leave the device. */
export function searchQueryFor({ profile, globalHash }: FingerprintSet, cutoff: SearchCutoff): SearchQuery {
  return {
    globalHash,
    profileId: profile.id,
    profileVersion: profile.version,
    gridSize: profile.grid.size,
    maxDistance: cutoff,
    limit: SEARCH_LIMIT,
  };
}

export async function checkCandidates(
  records: readonly unknown[],
  query: FingerprintSet,
  cutoff: SearchCutoff,
): Promise<CheckedCandidates> {
  const accepted = new Map<string, Candidate>();
  const rejected: string[] = [];
  for (const record of records) {
    const checked = await checkCandidate(record, query, cutoff);
    if (typeof checked === "string") {
      rejected.push(checked);
      continue;
    }
    const id = checked.bundle.reference.manifest.registrationId;
    if (accepted.has(id)) rejected.push("The same registration ID was returned twice.");
    else accepted.set(id, checked);
  }
  const id = (candidate: Candidate) => candidate.bundle.reference.manifest.registrationId;
  return {
    candidates: [...accepted.values()].sort(
      (a, b) => a.globalDistance - b.globalDistance || (id(a) < id(b) ? -1 : 1),
    ),
    rejected,
  };
}

/** The candidate, or why the record is rejected. */
async function checkCandidate(record: unknown, query: FingerprintSet, cutoff: SearchCutoff): Promise<Candidate | string> {
  if (!isRecord(record)) return "Malformed search record.";
  const { manifest, timestampEvidence } = record;
  const verified = await verifyManifest({ manifest, timestampEvidence, context: APP_CONTEXT });
  if (!verified.ok) return verified.error.message;

  const distance = measureGlobalDistance({
    query,
    reference: verified.value.reference,
    policy: APP_POLICY,
  });
  if (!distance.ok) return distance.error.message;
  const globalDistance = distance.value;
  if (globalDistance > cutoff) {
    return `Global distance ${globalDistance}, computed here, is above the requested cutoff of ${cutoff}.`;
  }

  const hasTimestampProof = timestampEvidence !== undefined;
  const bundleText = serializeBundle({
    manifest: verified.value.reference.manifest,
    // Carried as received; its state is reported separately and never as confirmed.
    ...(hasTimestampProof ? { timestampEvidence: timestampEvidence as TimestampEvidence } : {}),
  });
  if (bundleText.length > MAX_BUNDLE_BYTES) return "The record is too large for a bundle.";
  return { bundle: toVerifiedBundle(verified.value, timestampEvidence), bundleText, globalDistance };
}

function isRecord(value: unknown): value is {
  manifest: unknown;
  timestampEvidence?: unknown;
  reportedGlobalDistance: number;
} {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const fields = value as Record<string, unknown>;
  const distance = fields["reportedGlobalDistance"];
  return (
    Object.hasOwn(fields, "manifest") &&
    Number.isInteger(distance) &&
    (distance as number) >= 0 &&
    (distance as number) <= 64 &&
    fields["timestampEvidence"] !== null &&
    Object.keys(fields).every((key) =>
      ["manifest", "timestampEvidence", "reportedGlobalDistance"].includes(key),
    )
  );
}
