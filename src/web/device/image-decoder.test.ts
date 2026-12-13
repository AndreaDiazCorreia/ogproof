// Node has no image decoder, so only the adapter's rejection paths run here.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ComputeFingerprintInput, Result } from "#contract";
import { createProfile } from "#engine";
import { computeFingerprint } from "./image-decoder.ts";

const errorCode = (result: Result<unknown>) => (result.ok ? undefined : result.error.code);

function input(bytes: unknown): ComputeFingerprintInput {
  const profile = createProfile(8);
  assert.ok(profile.ok);
  return { image: { bytes: bytes as Uint8Array, mediaType: "image/png" }, profile: profile.value };
}

test("rejects unsupported input with contract error codes", async () => {
  const text = new TextEncoder().encode("not an image");
  assert.equal(errorCode(await computeFingerprint(input(text))), "unsupported_image_format");
  assert.equal(errorCode(await computeFingerprint(input(new Uint8Array()))), "invalid_image");
  assert.equal(errorCode(await computeFingerprint(input("bytes"))), "invalid_image");
  const unsupported = { ...input(text), profile: {} as ComputeFingerprintInput["profile"] };
  assert.equal(errorCode(await computeFingerprint(unsupported)), "unsupported_profile");
});

const ascii = (text: string) => [...new TextEncoder().encode(text)];
const uint32 = (value: number) => [0, 8, 16, 24].map((shift) => (value >>> shift) & 0xff);

/** A chunk with its padding byte. The payloads are placeholders, not real pixels. */
const chunk = (type: string, payload: readonly number[]) => [
  ...ascii(type),
  ...uint32(payload.length),
  ...payload,
  ...(payload.length % 2 ? [0] : []),
];

function riff(form: string, ...chunks: number[][]): Uint8Array {
  const body = [...ascii(form), ...chunks.flat()];
  return Uint8Array.from([...ascii("RIFF"), ...uint32(body.length), ...body]);
}

const extended = (flags: number) => chunk("VP8X", [flags, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const lossy = chunk("VP8 ", [1, 2, 3]);

async function decodeFailure(bytes: Uint8Array) {
  const result = await computeFingerprint(input(bytes));
  assert.ok(!result.ok);
  return result.error;
}

test("accepts still WebP containers as far as the platform decoder", async () => {
  const stills = [
    riff("WEBP", lossy),
    riff("WEBP", chunk("VP8L", [0x2f, 0, 0, 0])),
    riff("WEBP", extended(0x10), chunk("ALPH", [0]), lossy),
    // Chunk names inside a payload are data, not chunks.
    riff("WEBP", extended(0x20), chunk("ICCP", ascii("ANIMANMF")), chunk("VP8 ", ascii("ANMF"))),
    Uint8Array.from([...riff("WEBP", lossy), 0, 0]),
  ];
  for (const bytes of stills) {
    // Node has no createImageBitmap, so reaching it means the container passed.
    assert.match((await decodeFailure(bytes)).message, /createImageBitmap/);
  }
});

test("does not take other RIFF files or partial signatures for WebP", async () => {
  const others = [
    riff("WAVE", chunk("fmt ", [0, 0])),
    riff("AVI ", lossy),
    Uint8Array.from(ascii("RIFF\0\0\0\0WEB")),
    Uint8Array.from(ascii("xxxx\0\0\0\0WEBP")),
  ];
  for (const bytes of others) {
    const error = await decodeFailure(bytes);
    assert.equal(error.code, "unsupported_image_format");
    assert.match(error.message, /JPEG, PNG, WebP or HEIC/);
  }
});

test("rejects animated WebP by flag or by chunk", async () => {
  const animations = [
    riff("WEBP", extended(0x02), lossy),
    riff("WEBP", chunk("ANIM", [0, 0, 0, 0, 0, 0])),
    riff("WEBP", extended(0), chunk("ANMF", lossy)),
  ];
  for (const bytes of animations) {
    const error = await decodeFailure(bytes);
    assert.equal(error.code, "unsupported_image_format");
    assert.match(error.message, /Animated WebP/);
  }
});

test("rejects truncated and corrupt WebP containers", async () => {
  const still = riff("WEBP", lossy);
  const oversizedChunk = Uint8Array.from(still);
  oversizedChunk[16] = 200;
  const missingPadding = still.slice(0, -1);
  new DataView(missingPadding.buffer).setUint32(4, missingPadding.length - 8, true);
  const broken = [
    missingPadding,
    still.subarray(0, still.length - 1),
    still.subarray(0, 12),
    oversizedChunk,
    riff("WEBP"),
    riff("WEBP", extended(0)),
    riff("WEBP", chunk("VP8X", [0]), lossy),
    riff("WEBP", lossy, ascii("JUNK")),
  ];
  for (const bytes of broken) {
    const error = await decodeFailure(bytes);
    assert.equal(error.code, "invalid_image");
    assert.match(error.message, /truncated or corrupt/);
  }
});

test("reports a missing platform decoder instead of rejecting the promise", async () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
  assert.equal(errorCode(await computeFingerprint(input(jpeg))), "unsupported_image_format");
});
