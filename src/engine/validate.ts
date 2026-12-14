// Runtime shape checks for comparison inputs. They say nothing about who made a value.
import type { ComparisonPolicy, ErrorCode, FingerprintSet, Result } from "#contract";
import { validateProfile } from "./profile.ts";

const HASH64 = /^[0-9a-f]{16}$/;
const MAX_LUMA_VARIANCE = 16256.25;

export function validateFingerprintSet(input: unknown): Result<FingerprintSet> {
  if (!hasExactKeys(input, ["profile", "globalHash", "tiles"])) {
    return invalidFingerprint("A fingerprint set needs exactly profile, globalHash and tiles.");
  }
  const profile = validateProfile(input["profile"]);
  if (!profile.ok) return profile;
  if (!isHash64(input["globalHash"])) {
    return invalidFingerprint("globalHash must be 16 lowercase hex characters.");
  }
  const tiles = input["tiles"];
  const count = profile.value.grid.size ** 2;
  if (!Array.isArray(tiles) || tiles.length !== count) {
    return invalidFingerprint(`Expected exactly ${count} tiles.`);
  }
  // Indexed loop: array iteration helpers skip holes.
  for (let index = 0; index < count; index++) {
    const tile: unknown = tiles[index];
    if (
      !hasExactKeys(tile, ["index", "structureHash", "meanRgb", "stdRgb", "lumaVariance"]) ||
      tile["index"] !== index ||
      !isHash64(tile["structureHash"]) ||
      !isRgb(tile["meanRgb"]) ||
      !isRgb(tile["stdRgb"]) ||
      !isInRange(tile["lumaVariance"], MAX_LUMA_VARIANCE)
    ) {
      return invalidFingerprint(`Tile ${index} is malformed.`);
    }
  }
  return { ok: true, value: input as unknown as FingerprintSet };
}

/** Checks rule identifiers and ranges. No threshold values are built into the engine. */
export function validatePolicy(input: unknown): Result<ComparisonPolicy> {
  const keys = [
    "id",
    "version",
    "decisionRule",
    "globalMaxHamming",
    "structureMaxHamming",
    "meanColorMaxDelta",
    "stdColorMaxDelta",
    "flatVarianceThreshold",
  ];
  if (
    !hasExactKeys(input, keys) ||
    input["id"] !== "ogproof-comparison" ||
    input["decisionRule"] !== "structure-or-color-v1" ||
    !Number.isSafeInteger(input["version"]) ||
    (input["version"] as number) < 1 ||
    !isHamming(input["globalMaxHamming"]) ||
    !isHamming(input["structureMaxHamming"]) ||
    !isInRange(input["meanColorMaxDelta"], 255) ||
    !isInRange(input["stdColorMaxDelta"], 255) ||
    !isInRange(input["flatVarianceThreshold"], MAX_LUMA_VARIANCE)
  ) {
    return failure(
      "unsupported_policy",
      "Comparison policy is not a supported structure-or-color-v1 policy with values in range.",
    );
  }
  return { ok: true, value: input as unknown as ComparisonPolicy };
}

function hasExactKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

const isHash64 = (value: unknown) => typeof value === "string" && HASH64.test(value);

const isInRange = (value: unknown, max: number) =>
  typeof value === "number" && value >= 0 && value <= max;

const isHamming = (value: unknown) => Number.isInteger(value) && isInRange(value, 64);

const isByte = (value: unknown) => Number.isInteger(value) && isInRange(value, 255);

const isRgb = (value: unknown) =>
  Array.isArray(value) && value.length === 3 && isByte(value[0]) && isByte(value[1]) && isByte(value[2]);

function invalidFingerprint(message: string): Result<never> {
  return failure("invalid_fingerprint", message);
}

function failure(code: ErrorCode, message: string): Result<never> {
  return { ok: false, error: { code, message } };
}
