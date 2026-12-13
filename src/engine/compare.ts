import type {
  ComparisonPolicy,
  ComparisonResult,
  ErrorCode,
  FingerprintSet,
  Hash64Hex,
  OgproofOperations,
  RegionResult,
  RegionStatus,
  Result,
  RgbTuple,
  TileDescriptor,
  VisualStatus,
} from "#contract";
import { validateFingerprintSet, validatePolicy } from "./validate.ts";

export interface VisualComparisonInput {
  readonly query: FingerprintSet;
  /** Locally generated or otherwise unverified; nothing is assumed about its origin. */
  readonly reference: FingerprintSet;
  readonly policy: ComparisonPolicy;
}

/**
 * The contract's compareFingerprints operation.
 *
 * This function performs no cryptographic verification. By TypeScript convention
 * the caller passes only a VerifiedReference returned by registry verification;
 * the signature, Merkle root, registration id and timestamp are not rechecked
 * here. Only the shapes used for comparison and the profile and policy equality
 * preconditions are.
 */
export const compareFingerprints: OgproofOperations["compareFingerprints"] = (input) => {
  const reference = input?.reference;
  const payload = reference?.manifest?.payload;
  if (reference?.integrity !== "valid" || !payload) {
    return failure("invalid_manifest", "A verified reference is required.");
  }

  const signed = validatePolicy(payload.policy);
  if (!signed.ok) return signed;
  const local = validatePolicy(input.policy);
  if (!local.ok) return local;
  if (!samePolicy(signed.value, local.value)) {
    return failure("unsupported_policy", "The signed policy differs from the local policy.");
  }

  return compareVisualOnly({
    query: input.query,
    reference: {
      profile: payload.profile,
      globalHash: payload.globalHash,
      tiles: reference.manifest.tiles,
    },
    policy: local.value,
  });
};

/**
 * Visual comparison of two fingerprint sets under an explicit policy. It does not
 * establish provenance, signature validity, timestamps or any eligibility beyond
 * the visual global threshold.
 */
export function compareVisualOnly(input: VisualComparisonInput): Result<ComparisonResult> {
  const query = validateFingerprintSet(input?.query);
  if (!query.ok) return query;
  const reference = validateFingerprintSet(input.reference);
  if (!reference.ok) return reference;
  const policy = validatePolicy(input.policy);
  if (!policy.ok) return policy;

  // Every other profile field is fixed by validation.
  const grid = query.value.profile.grid.size;
  if (reference.value.profile.grid.size !== grid) {
    return failure("unsupported_profile", "Query and reference use different grid sizes.");
  }

  const globalDistance = hammingDistance(query.value.globalHash, reference.value.globalHash);
  if (globalDistance > policy.value.globalMaxHamming) {
    return { ok: true, value: { eligibility: "outside_threshold", globalDistance, visual: null } };
  }

  const regions = query.value.tiles.map((tile, index) =>
    compareRegion(tile, reference.value.tiles[index]!, grid, policy.value),
  );
  const has = (status: RegionStatus) => regions.some((region) => region.status === status);
  const status: VisualStatus = has("difference_detected")
    ? "differences_detected"
    : has("inconclusive")
      ? "inconclusive"
      : "no_differences_detected";
  return {
    ok: true,
    value: { eligibility: "within_threshold", globalDistance, visual: { status, regions } },
  };
}

function compareRegion(
  query: TileDescriptor,
  reference: TileDescriptor,
  grid: number,
  policy: ComparisonPolicy,
): RegionResult {
  const structureDistance = hammingDistance(query.structureHash, reference.structureHash);
  const meanColorDistance = maxChannelDistance(query.meanRgb, reference.meanRgb);
  const stdColorDistance = maxChannelDistance(query.stdRgb, reference.stdRgb);
  const textured =
    query.lumaVariance > policy.flatVarianceThreshold &&
    reference.lumaVariance > policy.flatVarianceThreshold;

  let status: RegionStatus;
  if (
    meanColorDistance > policy.meanColorMaxDelta ||
    stdColorDistance > policy.stdColorMaxDelta
  ) {
    status = "difference_detected";
  } else if (!textured) {
    status = "inconclusive";
  } else {
    status =
      structureDistance > policy.structureMaxHamming
        ? "difference_detected"
        : "no_difference_detected";
  }

  const { index } = query;
  return {
    index,
    box: {
      x: (index % grid) / grid,
      y: Math.floor(index / grid) / grid,
      width: 1 / grid,
      height: 1 / grid,
    },
    structureDistance,
    meanColorDistance,
    stdColorDistance,
    status,
  };
}

function hammingDistance(a: Hash64Hex, b: Hash64Hex): number {
  let bits = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let distance = 0;
  for (; bits > 0n; bits &= bits - 1n) distance++;
  return distance;
}

const maxChannelDistance = (a: RgbTuple, b: RgbTuple) =>
  Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));

// Both sides already have exactly the policy fields.
const samePolicy = (a: ComparisonPolicy, b: ComparisonPolicy) =>
  (Object.keys(a) as (keyof ComparisonPolicy)[]).every((key) => a[key] === b[key]);

function failure(code: ErrorCode, message: string): Result<never> {
  return { ok: false, error: { code, message } };
}
