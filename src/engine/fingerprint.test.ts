// Synthetic rasters only; expected values are derived by hand, not by the engine.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { FingerprintSet, GridSize, ProcessingProfile, Result } from "#contract";
import {
  createProfile,
  dHash64,
  fingerprintImage,
  fingerprintNormalizedImage,
  validateProfile,
} from "#engine";
import type { DecodedImage, NormalizedImage, Raster } from "#engine";

const GRIDS: readonly GridSize[] = [4, 8, 16];
const ZERO = "0000000000000000";
const ONES = "ffffffffffffffff";

function valueOf<T>(result: Result<T>): T {
  assert.ok(result.ok, result.ok ? undefined : result.error.message);
  return result.value;
}

const errorCode = (result: Result<unknown>) => (result.ok ? undefined : result.error.code);

const profile = (size: GridSize = 8) => valueOf(createProfile(size));

const hashOf = (width: number, height: number, value: (x: number, y: number) => number) =>
  valueOf(
    dHash64({
      data: Uint8Array.from({ length: width * height }, (_, i) =>
        value(i % width, Math.floor(i / width)),
      ),
      width,
      height,
      channels: 1,
    }),
  );

/** A normalized image with rec601 luminance written out independently. */
function normalized(color: (x: number, y: number) => readonly number[]): NormalizedImage {
  const rgb = new Uint8Array(512 * 512 * 3);
  const luminance = new Uint8Array(512 * 512);
  for (let i = 0; i < luminance.length; i++) {
    const [r, g, b] = color(i % 512, Math.floor(i / 512)) as [number, number, number];
    rgb.set([r, g, b], i * 3);
    luminance[i] = Math.floor((77 * r + 150 * g + 29 * b + 128) / 256);
  }
  return { width: 512, height: 512, rgb, luminance };
}

const gray = (value: number) => [value, value, value];

const describe = (image: NormalizedImage, size?: GridSize): FingerprintSet =>
  valueOf(fingerprintNormalizedImage({ image, profile: profile(size) }));

function decoded(color: (x: number, y: number) => readonly number[]): DecodedImage {
  const data = new Uint8Array(512 * 512 * 4);
  for (let i = 0; i < 512 * 512; i++) {
    data.set([...color(i % 512, Math.floor(i / 512)), 255], i * 4);
  }
  return { data, width: 512, height: 512, orientation: 1, orientationApplied: true };
}

test("dHash sets a bit only when the left sample is strictly greater", () => {
  assert.equal(hashOf(9, 8, (x) => 100 - x), ONES);
  assert.equal(hashOf(9, 8, (x) => x), ZERO);
  assert.equal(hashOf(9, 8, () => 90), ZERO);
});

test("dHash is row-major with the first comparison most significant", () => {
  const only = (column: number, row: number) =>
    hashOf(9, 8, (x, y) => (x === column && y === row ? 1 : 0));
  assert.equal(only(0, 0), "8000000000000000");
  assert.equal(only(7, 0), "0100000000000000");
  assert.equal(only(0, 1), "0080000000000000");
  assert.equal(only(7, 7), "0000000000000001");
  assert.equal(hashOf(9, 8, (x, y) => (y === 0 && x % 2 === 0 ? 9 : 0)), "aa00000000000000");
});

test("dHash area-averages to 9 x 8 and rounds halves up before comparing", () => {
  // Sample 0 averages 1 and 2 to 2, the others are 1. Truncation would tie them.
  const row = [1, 2, ...Array<number>(16).fill(1)];
  assert.equal(hashOf(18, 8, (x) => row[x]!), "8080808080808080");
});

test("describes flat color with zero variation and zero hashes", () => {
  for (const size of GRIDS) {
    const result = describe(normalized(() => [10, 20, 30]), size);
    assert.equal(result.globalHash, ZERO);
    assert.equal(result.tiles.length, size * size);
    result.tiles.forEach((tile, index) => {
      assert.deepEqual(tile, {
        index,
        structureHash: ZERO,
        meanRgb: [10, 20, 30],
        stdRgb: [0, 0, 0],
        lumaVariance: 0,
      });
    });
  }
});

test("computes population std from unrounded means, per channel", () => {
  // Red: a quarter 15, rest 0. Mean 3.75, std 6.495 (6.5 from the rounded mean).
  // Green: constant. Blue: half 10, half 13, so mean 11.5 and std 1.5 round up.
  const image = normalized((x) => [x % 4 === 0 ? 15 : 0, 200, x % 2 === 0 ? 10 : 13]);
  for (const size of GRIDS) {
    for (const tile of describe(image, size).tiles) {
      assert.deepEqual(tile.meanRgb, [4, 200, 12]);
      assert.deepEqual(tile.stdRgb, [6, 0, 2]);
    }
  }
});

test("keeps luminance variance unrounded and reaches its maximum", () => {
  // A quarter 15 and the rest 0: 15 * 15 * 3 / 16.
  const quarter = describe(normalized((x) => gray(x % 4 === 0 ? 15 : 0)));
  assert.ok(quarter.tiles.every((tile) => tile.lumaVariance === 42.1875));

  const extreme = describe(normalized((x) => gray(x % 2 === 0 ? 255 : 0)));
  for (const tile of extreme.tiles) {
    assert.equal(tile.lumaVariance, 16256.25);
    assert.deepEqual(tile.meanRgb, [128, 128, 128]);
    assert.deepEqual(tile.stdRgb, [128, 128, 128]);
  }
});

for (const size of GRIDS) {
  const side = 512 / size;

  test(`assigns tiles row-major on the ${size} x ${size} grid`, () => {
    const color = (x: number, y: number) => [
      Math.floor(y / side) * 10,
      Math.floor(x / side) * 10,
      7,
    ];
    const result = valueOf(fingerprintImage({ image: decoded(color), profile: profile(size) }));
    assert.equal(result.tiles.length, size * size);
    result.tiles.forEach((tile, i) => {
      assert.equal(tile.index, i);
      assert.deepEqual(tile.meanRgb, [Math.floor(i / size) * 10, (i % size) * 10, 7]);
      assert.deepEqual(tile.stdRgb, [0, 0, 0]);
    });
  });

  test(`keeps structure and variance inside one tile on the ${size} x ${size} grid`, () => {
    // A falling ramp fills the tile at row 1, column 2; everything else is black.
    const image = normalized((x, y) =>
      x >= 2 * side && x < 3 * side && y >= side && y < 2 * side
        ? gray(255 - (x - 2 * side))
        : gray(0),
    );
    for (const tile of describe(image, size).tiles) {
      const inside = tile.index === size + 2;
      assert.equal(tile.structureHash, inside ? ONES : ZERO);
      assert.equal(tile.lumaVariance > 0, inside);
    }
  });
}

test("computes a global hash independent of the grid", () => {
  // Falls across the top half and rises across the bottom half.
  const image = normalized((x, y) => gray(y < 256 ? 255 - (x >> 1) : x >> 1));
  for (const size of GRIDS) {
    assert.equal(describe(image, size).globalHash, "ffffffff00000000");
  }
});

test("is repeatable, matches the decoded entry point, and does not mutate input", () => {
  const color = (x: number, y: number) => [(x * 7 + y) % 256, (x ^ y) & 255, (y * 3) % 256];
  const source = decoded(color);
  const image = normalized(color);
  const before = {
    data: source.data.slice(),
    rgb: image.rgb.slice(),
    luminance: image.luminance.slice(),
  };
  const requested = profile(16);
  const first = valueOf(fingerprintImage({ image: source, profile: requested }));
  assert.deepEqual(valueOf(fingerprintImage({ image: source, profile: requested })), first);
  assert.deepEqual(describe(image, 16), first);
  assert.deepEqual(source.data, before.data);
  assert.deepEqual(image.rgb, before.rgb);
  assert.deepEqual(image.luminance, before.luminance);
  assert.deepEqual(first.profile, requested);
  assert.notEqual(first.profile, requested);
});

test("creates profiles only for supported grids", () => {
  for (const size of GRIDS) {
    const created = profile(size);
    assert.equal(created.grid.size, size);
    assert.ok(validateProfile(created).ok);
  }
  for (const size of [0, 2, 5, 32, "8", undefined, null]) {
    assert.equal(errorCode(createProfile(size)), "unsupported_profile");
  }
});

test("rejects malformed inputs and profiles", () => {
  const image = normalized(() => [0, 0, 0]);
  const images: unknown[] = [
    undefined,
    null,
    {},
    { ...image, width: 256 },
    { ...image, height: 511 },
    { ...image, rgb: image.rgb.subarray(1) },
    { ...image, rgb: Array.from(image.rgb) },
    { ...image, luminance: image.luminance.subarray(1) },
    { ...image, luminance: undefined },
  ];
  for (const candidate of images) {
    const result = fingerprintNormalizedImage({
      image: candidate as NormalizedImage,
      profile: profile(),
    });
    assert.equal(errorCode(result), "invalid_image");
  }

  const bad = { ...profile(), version: 2 } as unknown as ProcessingProfile;
  assert.equal(errorCode(fingerprintNormalizedImage({ image, profile: bad })), "unsupported_profile");
  const source = decoded(() => [0, 0, 0]);
  assert.equal(errorCode(fingerprintImage({ image: source, profile: bad })), "unsupported_profile");
  assert.equal(
    errorCode(fingerprintImage({ image: { ...source, width: 511 }, profile: profile() })),
    "invalid_image",
  );
  assert.equal(
    errorCode(fingerprintImage(undefined as unknown as Parameters<typeof fingerprintImage>[0])),
    "unsupported_profile",
  );

  const raster = { data: new Uint8Array(72), width: 9, height: 8, channels: 1 };
  for (const candidate of [
    null,
    { ...raster, channels: 3, data: new Uint8Array(216) },
    { ...raster, data: new Uint8Array(71) },
  ]) {
    assert.equal(errorCode(dHash64(candidate as Raster)), "invalid_image");
  }
});
