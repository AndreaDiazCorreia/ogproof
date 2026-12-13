import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { crc32 } from "node:zlib";
import { createProfile, fingerprintImage, hammingDistance } from "#engine";
import { decodeImageBytes } from "./decode.ts";
import { encodeJpeg, encodePng, texture } from "./smoke.ts";
import type { Paint } from "./smoke.ts";

const paint = texture(7);
/** Upright 512 x 384; the stored 384 x 512 file needs EXIF orientation 6 (90 degrees clockwise). */
const stored: Paint = (x, y) => paint(511 - y, x);

/** Minimal little-endian TIFF block holding only the orientation tag. */
function tiff(orientation: number): Buffer {
  const data = Buffer.alloc(26);
  data.write("II", 0, "latin1");
  data.writeUInt16LE(42, 2);
  data.writeUInt32LE(8, 4);
  data.writeUInt16LE(1, 8);
  data.writeUInt16LE(0x0112, 10);
  data.writeUInt16LE(3, 12);
  data.writeUInt32LE(1, 14);
  data.writeUInt16LE(orientation, 18);
  return data;
}

/** TIFF block whose Exif sub-IFD holds only the ColorSpace tag. */
function tiffColorSpace(value: number): Buffer {
  const data = Buffer.alloc(44);
  data.write("II", 0, "latin1");
  data.writeUInt16LE(42, 2);
  data.writeUInt32LE(8, 4);
  data.writeUInt16LE(1, 8);
  data.writeUInt16LE(0x8769, 10);
  data.writeUInt16LE(4, 12);
  data.writeUInt32LE(1, 14);
  data.writeUInt32LE(26, 18);
  data.writeUInt16LE(1, 26);
  data.writeUInt16LE(0xa001, 28);
  data.writeUInt16LE(3, 30);
  data.writeUInt32LE(1, 32);
  data.writeUInt16LE(value, 36);
  return data;
}

function withJpegSegment(jpeg: Buffer, marker: number, payload: Buffer): Buffer {
  const header = Buffer.from([0xff, marker, 0, 0]);
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), header, payload, jpeg.subarray(2)]);
}

function withPngChunk(png: Buffer, type: string, payload: Buffer): Buffer {
  const chunk = Buffer.alloc(12 + payload.length);
  chunk.writeUInt32BE(payload.length, 0);
  chunk.write(type, 4, "latin1");
  payload.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + payload.length)), 8 + payload.length);
  // After the signature (8) and IHDR (25).
  return Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
}

async function decode(bytes: Buffer) {
  const result = await decodeImageBytes(bytes);
  assert.ok(result.ok, result.ok ? "" : result.error.message);
  return result.value;
}

async function globalHash(bytes: Buffer): Promise<string> {
  const profile = createProfile(8);
  assert.ok(profile.ok);
  const result = fingerprintImage({ image: (await decode(bytes)).image, profile: profile.value });
  assert.ok(result.ok);
  return result.value.globalHash;
}

test("applies JPEG and PNG EXIF orientation exactly once", async () => {
  const exif = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff(6)]);
  const jpeg = withJpegSegment(encodeJpeg(stored, 95, 384, 512), 0xe1, exif);
  const png = withPngChunk(encodePng(stored, 384, 512), "eXIf", tiff(6));
  const upright = await globalHash(encodePng(paint, 512, 384));

  for (const bytes of [jpeg, png]) {
    const { image } = await decode(bytes);
    assert.deepEqual([image.width, image.height, image.orientation, image.orientationApplied], [384, 512, 6, false]);
    assert.ok(hammingDistance(await globalHash(bytes), upright) <= 2);
  }
  assert.ok(hammingDistance(await globalHash(encodePng(stored, 384, 512)), upright) > 10);
});

test("rejects color metadata it cannot honor", async () => {
  const jpeg = encodeJpeg(paint, 90, 64, 64);
  const png = encodePng(paint, 64, 64);
  const gamma = Buffer.from([0, 0, 0xb1, 0x8f]);
  const cases: [string, Buffer][] = [
    ["JPEG ICC", withJpegSegment(jpeg, 0xe2, Buffer.from("ICC_PROFILE\0\x01\x01x", "latin1"))],
    ["iCCP", withPngChunk(png, "iCCP", Buffer.from("p\0\0x", "latin1"))],
    ["gAMA", withPngChunk(png, "gAMA", gamma)],
    ["cHRM", withPngChunk(png, "cHRM", Buffer.alloc(32))],
    ["cICP", withPngChunk(withPngChunk(png, "sRGB", Buffer.from([0])), "cICP", Buffer.from([12, 13, 0, 1]))],
    ["iCCP with sRGB", withPngChunk(withPngChunk(png, "sRGB", Buffer.from([0])), "iCCP", Buffer.from("p\0\0x", "latin1"))],
    ["EXIF Adobe RGB", withPngChunk(png, "eXIf", tiffColorSpace(2))],
  ];
  for (const [name, bytes] of cases) {
    const result = await decodeImageBytes(bytes);
    assert.ok(!result.ok, name);
    assert.equal(result.error.code, "unsupported_image_format", name);
    assert.match(result.error.message, /color metadata/, name);
  }
});

test("accepts files that declare sRGB", async () => {
  const png = encodePng(paint, 64, 64);
  const declared = withPngChunk(
    withPngChunk(png, "gAMA", Buffer.from([0, 0, 0xb1, 0x8f])),
    "sRGB",
    Buffer.from([0]),
  );
  const exif = withPngChunk(png, "eXIf", tiffColorSpace(1));
  for (const bytes of [declared, exif]) {
    const decoded = await decode(bytes);
    assert.deepEqual(decoded.warnings, []);
    assert.deepEqual(decoded.image.data, (await decode(png)).image.data);
  }
});

test("rejects unsupported, corrupt and oversized input", async () => {
  const png = encodePng(paint, 64, 64);
  const jpeg = encodeJpeg(paint, 90, 64, 64);
  const huge = Buffer.from(png);
  huge.writeUInt32BE(100_000, 16);
  const interlaced = Buffer.from(png);
  interlaced[28] = 1;
  const badCrc = Buffer.from(png);
  badCrc[badCrc.length - 20]! ^= 0xff;
  const hugeJpeg = Buffer.from(jpeg);
  const frame = hugeJpeg.indexOf(Buffer.from([0xff, 0xc0]));
  hugeJpeg.writeUInt16BE(60_000, frame + 5);

  const cases: [string, Buffer][] = [
    ["GIF", Buffer.from("GIF89a-not-supported")],
    ["empty", Buffer.alloc(0)],
    ["truncated PNG", png.subarray(0, png.length - 40)],
    ["truncated JPEG", jpeg.subarray(0, jpeg.length - 200)],
    ["corrupt PNG data", badCrc],
    ["interlaced PNG", interlaced],
    ["huge PNG header", huge],
    ["huge JPEG header", hugeJpeg],
    ["animated PNG", withPngChunk(png, "acTL", Buffer.alloc(8))],
  ];
  for (const [name, bytes] of cases) {
    const result = await decodeImageBytes(bytes);
    assert.equal(result.ok, false, name);
  }
});

test("decodes a still HEIC for evaluation without a second orientation pass", async () => {
  const bytes = readFileSync(new URL("../../tests/fixtures/gradient.heic", import.meta.url));
  const { format, image } = await decode(bytes);
  assert.equal(format, "heic");
  assert.equal(image.orientationApplied, true);
  assert.equal((await globalHash(bytes)).length, 16);
});
