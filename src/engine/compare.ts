import type {
  CompareFingerprintsInput,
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

/** Which measurements are above their policy threshold. */
export interface ThresholdCrossings {
  /** Always false without reliable structure: the hash distance is then not used. */
  readonly structure: boolean;
  readonly meanColor: boolean;
  readonly stdColor: boolean;
}

export interface RegionMeasurement extends RegionResult {
  /** Both luminance variances are above the flat threshold, whatever the color says. */
  readonly structureReliable: boolean;
  readonly exceeds: ThresholdCrossings;
}

export interface RegionalInspection {
  /** Context only: it never decides whether regions are measured. */
  readonly globalDistance: number;
  readonly exceedsGlobalThreshold: boolean;
  /** The signed policy, equal to the local one, that judged the measurements. */
  readonly policy: ComparisonPolicy;
  readonly status: VisualStatus;
  /** Exactly grid.size ** 2 row-major measurements. */
  readonly regions: readonly RegionMeasurement[];
  /**
   * Every validated fingerprint field equals the reference's. It does not show
   * that the files or pixels are identical, and it changes neither the status
   * nor any region's reliability.
   */
  readonly fingerprintsEqual: boolean;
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
  const trusted = fromVerifiedReference(input);
  return trusted.ok ? compareVisualOnly(trusted.value) : trusted;
};

/**
 * Regional inspection of a verified reference that the user chose explicitly.
 * compareFingerprints answers whether a search candidate is eligible; this
 * measures every region at any global distance and only reports how that
 * distance relates to the policy's cutoff. The preconditions are the same, and
 * no cryptography is rechecked here either.
 */
export function inspectRegions(input: CompareFingerprintsInput): Result<RegionalInspection> {
  const trusted = fromVerifiedReference(input);
  if (!trusted.ok) return trusted;
  const checked = validateComparison(trusted.value);
  if (!checked.ok) return checked;

  const { globalDistance, policy } = checked.value;
  const regions = measureRegions(checked.value);
  return {
    ok: true,
    value: {
      globalDistance,
      exceedsGlobalThreshold: globalDistance > policy.globalMaxHamming,
      policy,
      status: aggregate(regions),
      regions,
      fingerprintsEqual: sameFingerprints(checked.value),
    },
  };
}

/**
 * Compares the stored fields themselves, never distances or thresholds. Both
 * sides are validated and share a grid size, which fixes the whole profile.
 */
function sameFingerprints({ query, reference }: VisualComparisonInput): boolean {
  const sameRgb = (a: RgbTuple, b: RgbTuple) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  return (
    query.globalHash === reference.globalHash &&
    query.tiles.every((tile, position) => {
      const other = reference.tiles[position]!;
      return (
        tile.index === other.index &&
        tile.structureHash === other.structureHash &&
        sameRgb(tile.meanRgb, other.meanRgb) &&
        sameRgb(tile.stdRgb, other.stdRgb) &&
        tile.lumaVariance === other.lumaVariance
      );
    })
  );
}

/** The preconditions shared by both operations on a verified reference. */
function fromVerifiedReference(input: CompareFingerprintsInput): Result<VisualComparisonInput> {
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

  return {
    ok: true,
    value: {
      query: input.query,
      reference: {
        profile: payload.profile,
        globalHash: payload.globalHash,
        tiles: reference.manifest.tiles,
      },
      policy: local.value,
    },
  };
}

/**
 * Visual comparison of two fingerprint sets under an explicit policy. It does not
 * establish provenance, signature validity, timestamps or any eligibility beyond
 * the visual global threshold.
 */
export function compareVisualOnly(input: VisualComparisonInput): Result<ComparisonResult> {
  const checked = validateComparison(input);
  if (!checked.ok) return checked;

  const { globalDistance, policy } = checked.value;
  if (globalDistance > policy.globalMaxHamming) {
    return { ok: true, value: { eligibility: "outside_threshold", globalDistance, visual: null } };
  }

  // The contract's RegionResult carries none of the inspection-only fields.
  const regions = measureRegions(checked.value).map(
    ({ structureReliable: _reliable, exceeds: _exceeds, ...region }): RegionResult => region,
  );
  return {
    ok: true,
    value: {
      eligibility: "within_threshold",
      globalDistance,
      visual: { status: aggregate(regions), regions },
    },
  };
}

interface CheckedComparison extends VisualComparisonInput {
  readonly globalDistance: number;
}

function validateComparison(input: VisualComparisonInput): Result<CheckedComparison> {
  const query = validateFingerprintSet(input?.query);
  if (!query.ok) return query;
  const reference = validateFingerprintSet(input.reference);
  if (!reference.ok) return reference;
  const policy = validatePolicy(input.policy);
  if (!policy.ok) return policy;

  // Every other profile field is fixed by validation.
  if (reference.value.profile.grid.size !== query.value.profile.grid.size) {
    return failure("unsupported_profile", "Query and reference use different grid sizes.");
  }

  return {
    ok: true,
    value: {
      query: query.value,
      reference: reference.value,
      policy: policy.value,
      globalDistance: hammingDistance(query.value.globalHash, reference.value.globalHash),
    },
  };
}

function measureRegions({ query, reference, policy }: VisualComparisonInput): RegionMeasurement[] {
  return query.tiles.map((tile, index) =>
    compareRegion(tile, reference.tiles[index]!, query.profile.grid.size, policy),
  );
}

function aggregate(regions: readonly RegionResult[]): VisualStatus {
  const has = (status: RegionStatus) => regions.some((region) => region.status === status);
  return has("difference_detected")
    ? "differences_detected"
    : has("inconclusive")
      ? "inconclusive"
      : "no_differences_detected";
}

function compareRegion(
  query: TileDescriptor,
  reference: TileDescriptor,
  grid: number,
  policy: ComparisonPolicy,
): RegionMeasurement {
  const structureDistance = hammingDistance(query.structureHash, reference.structureHash);
  const meanColorDistance = maxChannelDistance(query.meanRgb, reference.meanRgb);
  const stdColorDistance = maxChannelDistance(query.stdRgb, reference.stdRgb);
  const structureReliable =
    query.lumaVariance > policy.flatVarianceThreshold &&
    reference.lumaVariance > policy.flatVarianceThreshold;
  const exceeds: ThresholdCrossings = {
    structure: structureReliable && structureDistance > policy.structureMaxHamming,
    meanColor: meanColorDistance > policy.meanColorMaxDelta,
    stdColor: stdColorDistance > policy.stdColorMaxDelta,
  };
  const status: RegionStatus =
    exceeds.meanColor || exceeds.stdColor || exceeds.structure
      ? "difference_detected"
      : structureReliable
        ? "no_difference_detected"
        : "inconclusive";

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
    structureReliable,
    exceeds,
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
