import type { ProcessingProfile, Result } from "./contracts.js";

/** Accepts only the exact `ogproof-image` version 1 configurations. */
export function validateProfile(profile: unknown): Result<ProcessingProfile> {
  const size = (profile as ProcessingProfile | null | undefined)?.grid?.size;
  if (size === 4 || size === 8 || size === 16) {
    const supported: ProcessingProfile = {
      id: "ogproof-image",
      version: 1,
      orientation: "exif-applied",
      colorSpace: "srgb-u8",
      alphaBackground: [255, 255, 255],
      resize: {
        algorithm: "area-average-v1",
        width: 512,
        height: 512,
        fit: "stretch",
      },
      luminance: "rec601-integer-v1",
      grid: { size, order: "row-major" },
      globalHashAlgorithm: "dhash64-v1",
      regionalHashAlgorithm: "dhash64-v1",
      colorDescriptor: "rgb-mean-population-std-u8-v1",
    };
    if (isExactly(profile, supported)) {
      return { ok: true, value: supported };
    }
  }
  return {
    ok: false,
    error: {
      code: "unsupported_profile",
      message: "Processing profile is not a supported ogproof-image v1 profile.",
    },
  };
}

/** Structural equality that also rejects missing and unexpected fields. */
function isExactly(actual: unknown, expected: unknown): boolean {
  if (typeof expected !== "object" || expected === null) {
    return actual === expected;
  }
  if (
    typeof actual !== "object" ||
    actual === null ||
    Array.isArray(actual) !== Array.isArray(expected) ||
    // Object.keys skips holes, so it cannot detect a trailing empty slot.
    (Array.isArray(actual) &&
      actual.length !== (expected as readonly unknown[]).length)
  ) {
    return false;
  }
  const keys = Object.keys(expected);
  return (
    Object.keys(actual).length === keys.length &&
    keys.every(
      (key) =>
        Object.hasOwn(actual, key) &&
        isExactly(
          (actual as Record<string, unknown>)[key],
          (expected as Record<string, unknown>)[key],
        ),
    )
  );
}
