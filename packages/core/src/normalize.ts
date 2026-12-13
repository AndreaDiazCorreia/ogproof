import { isByteArray, isValidSize, resampleRows } from "./area-average.js";
import type { ProcessingProfile, Result } from "./contracts.js";
import { validateProfile } from "./profile.js";

export type ExifOrientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

/** Output of a platform decoder adapter. Encoded image bytes are not accepted. */
export interface DecodedImage {
  /**
   * Unpremultiplied 8-bit sRGB RGBA, row-major from the top-left, without row
   * padding: exactly width * height * 4 bytes. Color conversion to sRGB must
   * already have happened.
   */
  readonly data: Uint8Array | Uint8ClampedArray;
  /** Dimensions of `data` as laid out, not necessarily as displayed. */
  readonly width: number;
  readonly height: number;
  /** EXIF orientation of the source file; 1 when the tag is absent. */
  readonly orientation: ExifOrientation;
  /** True when `data` is already upright, so `orientation` must not be applied. */
  readonly orientationApplied: boolean;
}

export interface NormalizeImageInput {
  readonly image: DecodedImage;
  readonly profile: ProcessingProfile;
}

/** Upright, opaque 512 x 512 rasters, row-major from the top-left. */
export interface NormalizedImage {
  readonly width: 512;
  readonly height: 512;
  /** Interleaved RGB, width * height * 3 bytes. */
  readonly rgb: Uint8Array;
  /** `rec601-integer-v1` luminance, width * height bytes. */
  readonly luminance: Uint8Array;
}

const SIZE = 512;

/** Orients, composites onto white, resizes, and derives luminance. */
export function normalizeImage(
  input: NormalizeImageInput,
): Result<NormalizedImage> {
  const profile = validateProfile(input?.profile);
  if (!profile.ok) {
    return profile;
  }

  const image = input.image;
  if (typeof image !== "object" || image === null) {
    return invalidImage("A decoded image is required.");
  }
  const { data, width, height, orientation, orientationApplied } = image;
  if (!isValidSize(width, height)) {
    return invalidImage("Image dimensions are malformed or exceed the limits.");
  }
  if (!isByteArray(data) || data.length !== width * height * 4) {
    return invalidImage("Pixel data must hold width * height * 4 RGBA bytes.");
  }
  if (!Number.isInteger(orientation) || orientation < 1 || orientation > 8) {
    return invalidImage("EXIF orientation must be an integer from 1 to 8.");
  }
  if (typeof orientationApplied !== "boolean") {
    return invalidImage("orientationApplied must be a boolean.");
  }

  const row = new Uint8Array(width * 3);
  const compositeRow = (y: number): Uint8Array => {
    let source = y * width * 4;
    for (let target = 0; target < row.length; target += 3, source += 4) {
      const alpha = data[source + 3]!;
      const white = 255 * (255 - alpha);
      for (let c = 0; c < 3; c++) {
        row[target + c] = Math.floor(
          (2 * (data[source + c]! * alpha + white) + 255) / 510,
        );
      }
    }
    return row;
  };

  // Orienting after resizing gives the same bytes as orienting first: the target
  // is square and the area weights mirror and transpose exactly. This avoids a
  // second full-resolution buffer.
  const resized = resampleRows(compositeRow, width, height, 3, SIZE, SIZE);
  const rgb = orient(resized, orientationApplied ? 1 : orientation);

  const luminance = new Uint8Array(SIZE * SIZE);
  for (let i = 0; i < luminance.length; i++) {
    luminance[i] =
      (77 * rgb[i * 3]! + 150 * rgb[i * 3 + 1]! + 29 * rgb[i * 3 + 2]! + 128) >>
      8;
  }

  return { ok: true, value: { width: SIZE, height: SIZE, rgb, luminance } };
}

function invalidImage(message: string): Result<never> {
  return { ok: false, error: { code: "invalid_image", message } };
}

function orient(stored: Uint8Array, orientation: ExifOrientation): Uint8Array {
  if (orientation === 1) {
    return stored;
  }
  const last = SIZE - 1;
  const upright = new Uint8Array(stored.length);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      // Orientations 5..8 exchange the axes.
      let sx = orientation >= 5 ? y : x;
      let sy = orientation >= 5 ? x : y;
      if (orientation === 2 || orientation === 3) sx = last - sx;
      if (orientation === 3 || orientation === 4) sy = last - sy;
      if (orientation === 6 || orientation === 7) sy = last - sy;
      if (orientation === 7 || orientation === 8) sx = last - sx;
      const source = (sy * SIZE + sx) * 3;
      upright.set(stored.subarray(source, source + 3), (y * SIZE + x) * 3);
    }
  }
  return upright;
}
