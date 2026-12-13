import type { ProcessingProfile, Result } from "#contract";

/** The only supported `ogproof-image` version 1 configuration for a grid size. */
export function createProfile(gridSize: unknown): Result<ProcessingProfile> {
  if (gridSize !== 4 && gridSize !== 8 && gridSize !== 16) {
    return unsupportedProfile();
  }
  return {
    ok: true,
    value: {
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
      grid: { size: gridSize, order: "row-major" },
      globalHashAlgorithm: "dhash64-v1",
      regionalHashAlgorithm: "dhash64-v1",
      colorDescriptor: "rgb-mean-population-std-u8-v1",
    },
  };
}

/** Accepts only the exact `ogproof-image` version 1 configurations. */
export function validateProfile(profile: unknown): Result<ProcessingProfile> {
  const size = (profile as ProcessingProfile | null | undefined)?.grid?.size;
  const supported = createProfile(size);
  if (supported.ok && isExactly(profile, supported.value)) {
    return supported;
  }
  return unsupportedProfile();
}

function unsupportedProfile(): Result<never> {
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
  const prototype = Object.getPrototypeOf(actual);
  if (!Array.isArray(actual) && prototype !== Object.prototype && prototype !== null) return false;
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
