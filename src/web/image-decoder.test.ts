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

test("reports a missing platform decoder instead of rejecting the promise", async () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
  assert.equal(errorCode(await computeFingerprint(input(jpeg))), "unsupported_image_format");
});
