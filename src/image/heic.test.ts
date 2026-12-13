import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { displayP3ToSrgb } from "./color.ts";
import { decodeHeic, isHeic } from "./heic.ts";
import { heicColorSpace } from "./heic-color.ts";

const gradient = readFileSync(new URL("../../tests/fixtures/gradient.heic", import.meta.url));

test("recognizes still HEIC brands and excludes other ISO media", () => {
  assert.equal(isHeic(gradient), true);
  const copy = Buffer.from(gradient);
  copy.write("mif1", 8);
  assert.equal(isHeic(copy), true);
  copy.write("avif", 20);
  assert.equal(isHeic(copy), false);
  copy.write("hevc", 8);
  assert.equal(isHeic(copy), false);
  copy.write("heic", 8);
  assert.equal(isHeic(copy), true);
  assert.equal(isHeic(copy.subarray(0, 16)), false);
  copy.writeUInt32BE(15, 0);
  assert.equal(isHeic(copy), false);
});

test("a malformed container fails without breaking subsequent decodes", async () => {
  const broken = await decodeHeic(gradient.subarray(0, 28));
  assert.ok(!broken.ok);
  assert.equal(broken.error.code, "invalid_image");
  const decoded = await decodeHeic(gradient);
  assert.ok(decoded.ok);
  const { data, width, height, orientationApplied } = decoded.value;
  assert.deepEqual([width, height, orientationApplied], [64, 48, true]);
  assert.equal(data.length, width * height * 4);
  assert.ok(data[2]! > data[0]!);
  assert.ok(data.at(-4)! > data.at(-2)!);
  assert.deepEqual(await decodeHeic(gradient), decoded);
});

test("reads the primary image color properties and rejects unsupported transfers", async () => {
  assert.equal(await heicColorSpace(gradient), "srgb");
  const copy = Buffer.from(gradient);
  const nclx = copy.indexOf("nclx");
  assert.ok(nclx > 0);
  copy.writeUInt16BE(12, nclx + 4);
  assert.equal(await heicColorSpace(copy), "p3");
  copy.writeUInt16BE(16, nclx + 6);
  assert.equal(await heicColorSpace(copy), "unsupported");
  copy.writeUInt32BE(3, nclx - 8);
  await assert.rejects(heicColorSpace(copy), /box size/);
});

test("Display P3 conversion preserves alpha and neutral values and clips out-of-gamut red", () => {
  const pixels = Uint8Array.of(200, 120, 80, 128, 80, 80, 80, 255, 255, 0, 0, 0);
  displayP3ToSrgb(pixels);
  assert.deepEqual(pixels, Uint8Array.of(213, 115, 70, 128, 80, 80, 80, 255, 255, 0, 0, 0));
});
