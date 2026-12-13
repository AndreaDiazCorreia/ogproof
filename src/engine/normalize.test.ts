// Synthetic RGBA fixtures only. No encoded file or platform decoder is exercised.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import type { GridSize, ProcessingProfile, Result, RgbTuple } from "#contract";
import {
  areaAverage,
  MAX_DIMENSION,
  normalizeImage,
  validateProfile,
} from "#engine";
import type {
  DecodedImage,
  ExifOrientation,
  NormalizedImage,
  Raster,
} from "#engine";

type Pixels = readonly (readonly number[])[];
type Rows = readonly [string, ...string[]];

const profile = (size: GridSize = 8): ProcessingProfile => ({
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
});

const image = (
  width: number,
  height: number,
  pixels: Pixels,
  extra: Partial<DecodedImage> = {},
): DecodedImage => ({
  data: new Uint8Array(pixels.flat()),
  width,
  height,
  orientation: 1,
  orientationApplied: false,
  ...extra,
});

const solid = (width: number, height: number, rgba: readonly number[]) =>
  image(width, height, Array<readonly number[]>(width * height).fill(rgba));

function normalize(input: DecodedImage, size?: GridSize): NormalizedImage {
  const result = normalizeImage({ image: input, profile: profile(size) });
  assert.ok(result.ok, result.ok ? undefined : result.error.message);
  return result.value;
}

function valueOf<T>(result: Result<T>): T {
  assert.ok(result.ok, result.ok ? undefined : result.error.message);
  return result.value;
}

const errorCode = (result: Result<unknown>) =>
  result.ok ? undefined : result.error.code;

const rgbAt = ({ rgb }: NormalizedImage, x: number, y: number) => [
  ...rgb.subarray((y * 512 + x) * 3, (y * 512 + x) * 3 + 3),
];

function assertUniform(
  { rgb, luminance }: NormalizedImage,
  color: readonly number[],
  luma: number,
) {
  assert.equal(rgb.length, 512 * 512 * 3);
  assert.equal(luminance.length, 512 * 512);
  assert.ok(rgb.every((value, i) => value === color[i % 3]));
  assert.ok(luminance.every((value) => value === luma));
}

// Stored raster, 3 wide by 2 tall:  A B C / D E F
const letters: Readonly<Record<string, RgbTuple>> = {
  A: [250, 0, 0],
  B: [0, 250, 0],
  C: [0, 0, 250],
  D: [250, 250, 0],
  E: [0, 250, 250],
  F: [250, 0, 250],
};
const stored = Object.values(letters).map((rgb) => [...rgb, 255]);
const storedRows: Rows = ["ABC", "DEF"];

// Upright layouts written out by hand from the EXIF definitions.
const uprightLayouts: readonly (readonly [ExifOrientation, Rows])[] = [
  [1, storedRows],
  [2, ["CBA", "FED"]],
  [3, ["FED", "CBA"]],
  [4, ["DEF", "ABC"]],
  [5, ["AD", "BE", "CF"]],
  [6, ["DA", "EB", "FC"]],
  [7, ["FC", "EB", "DA"]],
  [8, ["CF", "BE", "AD"]],
];

function assertLayout(output: NormalizedImage, rows: Rows) {
  rows.forEach((row, r) => {
    [...row].forEach((letter, c) => {
      const x = Math.floor(((c + 0.5) * 512) / row.length);
      const y = Math.floor(((r + 0.5) * 512) / rows.length);
      assert.deepEqual(rgbAt(output, x, y), letters[letter], `cell ${c},${r}`);
    });
  });
}

for (const [orientation, rows] of uprightLayouts) {
  test(`applies EXIF orientation ${orientation} once`, () => {
    const input = image(3, 2, stored, { orientation });
    assertLayout(normalize(input), rows);
  });

  test(`does not reapply orientation ${orientation} after the decoder`, () => {
    const input = image(3, 2, stored, {
      orientation,
      orientationApplied: true,
    });
    assertLayout(normalize(input), storedRows);
  });
}

// Whole-output comparison, including the blended footprints between cells.
for (const [orientation, rows] of uprightLayouts) {
  test(`orientation ${orientation} matches the upright fixture byte for byte`, () => {
    const upright = image(
      rows[0].length,
      rows.length,
      [...rows.join("")].map((letter) => [...letters[letter]!, 255]),
    );
    const expected = normalize(upright);
    assert.deepEqual(normalize(image(3, 2, stored, { orientation })), expected);
    assert.deepEqual(
      normalize({ ...upright, orientation, orientationApplied: true }),
      expected,
    );
  });
}

test("composites transparent and partial alpha onto white", () => {
  const cases: [number[], number[]][] = [
    [[12, 34, 56, 0], [255, 255, 255]],
    [[0, 100, 200, 100], [155, 194, 233]],
    [[10, 100, 0, 200], [63, 133, 55]],
    [[0, 100, 255, 1], [254, 254, 255]],
    [[1, 2, 3, 255], [1, 2, 3]],
  ];
  for (const [rgba, expected] of cases) {
    assert.deepEqual(rgbAt(normalize(solid(1, 1, rgba)), 0, 0), expected);
  }
});

test("composites before averaging", () => {
  // Each output column covers one opaque black and one transparent red pixel.
  const pixels = Array.from({ length: 1024 }, (_, x) =>
    x % 2 === 0 ? [0, 0, 0, 255] : [255, 0, 0, 0],
  );
  assertUniform(normalize(image(1024, 1, pixels)), [128, 128, 128], 128);
});

test("computes known rec601 integer luminance values", () => {
  const cases: [number[], number][] = [
    [[0, 0, 0], 0],
    [[255, 255, 255], 255],
    [[255, 0, 0], 77],
    [[0, 255, 0], 149],
    [[0, 0, 255], 29],
    [[10, 20, 30], 18],
  ];
  for (const [rgb, luma] of cases) {
    assertUniform(normalize(solid(1, 1, [...rgb, 255])), rgb, luma);
  }
});

test("area-averages noninteger footprints", () => {
  const line = { data: new Uint8Array([0, 90, 255]), channels: 1 };
  const expected = new Uint8Array([30, 200]);
  assert.deepEqual(valueOf(areaAverage({ ...line, width: 3, height: 1 }, 2, 1)), expected);
  assert.deepEqual(valueOf(areaAverage({ ...line, width: 1, height: 3 }, 1, 2)), expected);

  // The center pixel covers 0.25 of each 2.25-pixel footprint.
  const center = new Uint8Array([0, 0, 0, 0, 90, 0, 0, 0, 0]);
  assert.deepEqual(
    valueOf(areaAverage({ data: center, width: 3, height: 3, channels: 1 }, 2, 2)),
    new Uint8Array([10, 10, 10, 10]),
  );
});

test("rounds halves up and keeps channels independent", () => {
  const data = new Uint8Array([0, 2, 1, 3]);
  assert.deepEqual(
    valueOf(areaAverage({ data, width: 2, height: 1, channels: 2 }, 1, 1)),
    new Uint8Array([1, 3]),
  );
});

test("upscales by overlap area", () => {
  const source = { data: new Uint8Array([0, 255]), width: 2, height: 1, channels: 1 };
  assert.deepEqual(valueOf(areaAverage(source, 4, 1)), new Uint8Array([0, 0, 255, 255]));
  assert.deepEqual(valueOf(areaAverage(source, 3, 2)), new Uint8Array([0, 128, 255, 0, 128, 255]));
});

test("normalizes noninteger downscaling", () => {
  // 768 columns map to 512 with a footprint of 1.5 source pixels.
  const pixels = Array.from({ length: 768 }, (_, x) => {
    const value = [0, 90, 255][x % 3]!;
    return [value, value, value, 255];
  });
  const output = normalize(image(768, 1, pixels));
  for (const y of [0, 511]) {
    for (let x = 0; x < 512; x++) {
      const value = x % 2 === 0 ? 30 : 200;
      assert.deepEqual(rgbAt(output, x, y), [value, value, value]);
    }
  }
});

test("preserves constant images when scaling up and down", () => {
  const sizes = [[1, 1], [7, 3], [512, 512], [700, 333], [1111, 1031]] as const;
  for (const [width, height] of sizes) {
    assertUniform(normalize(solid(width, height, [10, 20, 30, 255])), [10, 20, 30], 18);
  }
});

test("is repeatable, accepts clamped bytes, and does not mutate input", () => {
  const translucent = stored.map((rgba) => [...rgba.slice(0, 3), 100]);
  const input = image(3, 2, translucent, { orientation: 6 });
  const before = input.data.slice();
  const first = normalize(input);
  const second = normalize(input);
  const clamped = normalize({ ...input, data: new Uint8ClampedArray(input.data) });
  assert.deepEqual(input.data, before);
  assert.deepEqual(second, first);
  assert.deepEqual(clamped, first);
  assert.notEqual(second.rgb, first.rgb);
});

test("produces identical output for every supported grid", () => {
  const input = image(3, 2, stored);
  const baseline = normalize(input, 8);
  assert.deepEqual(normalize(input, 4), baseline);
  assert.deepEqual(normalize(input, 16), baseline);
});

test("rejects unsupported profiles", () => {
  const base = profile();
  const profiles: unknown[] = [
    undefined,
    null,
    {},
    { ...base, version: 2 },
    { ...base, version: "1" },
    { ...base, orientation: "raw" },
    { ...base, colorSpace: "display-p3" },
    { ...base, alphaBackground: [0, 0, 0] },
    { ...base, alphaBackground: [255, 255, 255, 255] },
    { ...base, alphaBackground: [255, 255] },
    // Trailing sparse slot: length 4 with only three keys.
    { ...base, alphaBackground: [255, 255, 255, ,] },
    { ...base, resize: { ...base.resize, width: 256 } },
    { ...base, resize: { ...base.resize, fit: "cover" } },
    { ...base, luminance: "rec709" },
    { ...base, grid: { size: 5, order: "row-major" } },
    { ...base, grid: { size: "8", order: "row-major" } },
    { ...base, grid: { size: 8, order: "column-major" } },
    { ...base, globalHashAlgorithm: "phash" },
    { ...base, regionalHashAlgorithm: "phash" },
    { ...base, colorDescriptor: "other" },
    { ...base, extra: true },
  ];
  for (const candidate of profiles) {
    assert.equal(errorCode(validateProfile(candidate)), "unsupported_profile");
    const result = normalizeImage({
      image: solid(1, 1, [0, 0, 0, 255]),
      profile: candidate as ProcessingProfile,
    });
    assert.equal(errorCode(result), "unsupported_profile");
  }
});

test("rejects malformed decoded images", () => {
  const valid = solid(2, 2, [0, 0, 0, 255]);
  const images: unknown[] = [
    undefined,
    null,
    { bytes: new Uint8Array([0xff, 0xd8, 0xff]) },
    ...[0, -2, 1.5, NaN, Infinity, "2", MAX_DIMENSION + 1].flatMap((value) => [
      { ...valid, width: value },
      { ...valid, height: value },
    ]),
    // Within the side limit but above the pixel limit: rejected on dimensions.
    { ...valid, width: MAX_DIMENSION, height: MAX_DIMENSION },
    { ...valid, data: new Uint8Array(15) },
    { ...valid, data: new Uint8Array(17) },
    { ...valid, data: Array(16).fill(0) },
    { ...valid, data: new Int8Array(16) },
    { ...valid, data: new Uint16Array(16) },
    ...[0, 9, 1.5, "1", undefined].map((orientation) => ({ ...valid, orientation })),
    { ...valid, orientation: 9, orientationApplied: true },
    { ...valid, orientationApplied: undefined },
    { ...valid, orientationApplied: 0 },
  ];
  for (const candidate of images) {
    const result = normalizeImage({
      image: candidate as DecodedImage,
      profile: profile(),
    });
    assert.equal(result.ok, false);
    assert.equal(errorCode(result), "invalid_image");
  }
});

test("rejects malformed rasters", () => {
  const source = { data: new Uint8Array(4), width: 2, height: 2, channels: 1 };
  const attempts = [
    areaAverage({ ...source, width: 3 }, 1, 1),
    areaAverage({ ...source, channels: 0 }, 1, 1),
    areaAverage({ ...source, channels: 5 }, 1, 1),
    areaAverage(source, 0, 1),
    areaAverage(source, 1, 1.5),
    areaAverage(source, MAX_DIMENSION, MAX_DIMENSION),
  ];
  attempts.push(
    areaAverage(null as unknown as Raster, 1, 1),
    areaAverage(undefined as unknown as Raster, 1, 1),
  );
  for (const result of attempts) {
    assert.equal(errorCode(result), "invalid_image");
  }
});

test("rejects objects posing as byte arrays", () => {
  const data = {
    length: 4,
    0: 12,
    [Symbol.toStringTag]: "Uint8Array",
  } as unknown as Uint8Array;
  const raster = areaAverage({ data, width: 4, height: 1, channels: 1 }, 1, 1);
  assert.equal(errorCode(raster), "invalid_image");
  const decoded = { ...solid(1, 1, [0, 0, 0, 255]), data };
  const result = normalizeImage({ image: decoded, profile: profile() });
  assert.equal(errorCode(result), "invalid_image");
});

test("accepts byte arrays from another realm", () => {
  const data: Uint8Array = runInNewContext("new Uint8Array([10, 20])");
  assert.equal(data instanceof Uint8Array, false);
  assert.deepEqual(
    valueOf(areaAverage({ data, width: 2, height: 1, channels: 1 }, 1, 1)),
    new Uint8Array([15]),
  );
});
