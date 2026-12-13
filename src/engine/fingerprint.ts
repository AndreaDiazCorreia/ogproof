import type {
  FingerprintSet,
  ProcessingProfile,
  Result,
  RgbTuple,
  TileDescriptor,
} from "#contract";
import { isByteArray } from "./area-average.ts";
import { dHash64 } from "./dhash.ts";
import { normalizeImage } from "./normalize.ts";
import type { NormalizedImage, NormalizeImageInput } from "./normalize.ts";
import { validateProfile } from "./profile.ts";

export interface FingerprintNormalizedImageInput {
  /** Output of normalizeImage; only its shape is checked here. */
  readonly image: NormalizedImage;
  readonly profile: ProcessingProfile;
}

const SIZE = 512;

/** Normalizes a decoded image and describes it. */
export function fingerprintImage(
  input: NormalizeImageInput,
): Result<FingerprintSet> {
  const normalized = normalizeImage(input);
  if (!normalized.ok) {
    return normalized;
  }
  return fingerprintNormalizedImage({
    image: normalized.value,
    profile: input.profile,
  });
}

/** Global hash and row-major tile descriptors of an already normalized image. */
export function fingerprintNormalizedImage(
  input: FingerprintNormalizedImageInput,
): Result<FingerprintSet> {
  const profile = validateProfile(input?.profile);
  if (!profile.ok) {
    return profile;
  }

  const image = input.image;
  if (
    image?.width !== SIZE ||
    image.height !== SIZE ||
    !isByteArray(image.rgb) ||
    image.rgb.length !== SIZE * SIZE * 3 ||
    !isByteArray(image.luminance) ||
    image.luminance.length !== SIZE * SIZE
  ) {
    return {
      ok: false,
      error: {
        code: "invalid_image",
        message: "A normalized 512 x 512 RGB and luminance image is required.",
      },
    };
  }

  const globalHash = dHash64({
    data: image.luminance,
    width: SIZE,
    height: SIZE,
    channels: 1,
  });
  if (!globalHash.ok) {
    return globalHash;
  }

  const grid = profile.value.grid.size;
  const tiles: TileDescriptor[] = [];
  for (let index = 0; index < grid * grid; index++) {
    const tile = describeTile(image, grid, index);
    if (!tile.ok) {
      return tile;
    }
    tiles.push(tile.value);
  }

  return {
    ok: true,
    value: { profile: profile.value, globalHash: globalHash.value, tiles },
  };
}

function describeTile(
  { rgb, luminance }: NormalizedImage,
  grid: number,
  index: number,
): Result<TileDescriptor> {
  const side = SIZE / grid;
  const left = (index % grid) * side;
  const top = Math.floor(index / grid) * side;

  const luma = new Uint8Array(side * side);
  for (let y = 0; y < side; y++) {
    const start = (top + y) * SIZE + left;
    luma.set(luminance.subarray(start, start + side), y * side);
  }
  const structureHash = dHash64({ data: luma, width: side, height: side, channels: 1 });
  if (!structureHash.ok) {
    return structureHash;
  }

  const channel = (c: number) =>
    statistics(side, (x, y) => rgb[((top + y) * SIZE + left + x) * 3 + c]!);
  const red = channel(0);
  const green = channel(1);
  const blue = channel(2);
  const gray = statistics(side, (x, y) => luma[y * side + x]!);

  // Math.round is floor(x + 0.5) for these nonnegative values.
  const meanRgb: RgbTuple = [
    Math.round(red.mean),
    Math.round(green.mean),
    Math.round(blue.mean),
  ];
  const stdRgb: RgbTuple = [
    Math.round(Math.sqrt(red.variance)),
    Math.round(Math.sqrt(green.variance)),
    Math.round(Math.sqrt(blue.variance)),
  ];
  return {
    ok: true,
    value: {
      index,
      structureHash: structureHash.value,
      meanRgb,
      stdRgb,
      lumaVariance: gray.variance,
    },
  };
}

/** Mean and population variance of a square region, accumulated row-major. */
function statistics(
  side: number,
  sample: (x: number, y: number) => number,
): { readonly mean: number; readonly variance: number } {
  let sum = 0;
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) sum += sample(x, y);
  }
  const mean = sum / (side * side);
  let squares = 0;
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) squares += (sample(x, y) - mean) ** 2;
  }
  return { mean, variance: squares / (side * side) };
}
