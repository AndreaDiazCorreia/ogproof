import assert from "node:assert/strict";
import { test } from "node:test";
import type { FingerprintSet } from "#contract";
import { createProfile } from "#engine";
import { parseReference, serializeReference } from "./reference-file.ts";

const profile = createProfile(4);
assert.ok(profile.ok);
const fingerprints: FingerprintSet = {
  profile: profile.value,
  globalHash: "0123456789abcdef",
  tiles: Array.from({ length: 16 }, (_, index) => ({
    index,
    structureHash: "0000000000000000",
    meanRgb: [1, 2, 3],
    stdRgb: [0, 0, 0],
    lumaVariance: 0.5,
  })),
};

test("exports and imports a raw FingerprintSet", () => {
  const text = serializeReference(fingerprints);
  assert.deepEqual(JSON.parse(text), fingerprints);
  assert.deepEqual(parseReference(text), { ok: true, value: fingerprints });
});

test("rejects unknown JSON, malformed sets and signed manifests", () => {
  const { profile, globalHash, tiles } = fingerprints;
  const manifest = {
    registrationId: "0".repeat(64),
    payload: { format: "ogproof/v1", profile, globalHash },
    tiles,
    signature: "",
  };
  const cases: readonly [string, string][] = [
    ["", "invalid_fingerprint"],
    ["null", "invalid_fingerprint"],
    ["[]", "invalid_fingerprint"],
    [JSON.stringify(manifest), "invalid_fingerprint"],
    [JSON.stringify({ ...fingerprints, signature: "x" }), "invalid_fingerprint"],
    [JSON.stringify({ ...fingerprints, tiles: [] }), "invalid_fingerprint"],
    [JSON.stringify({ ...fingerprints, profile: { ...profile, version: 2 } }), "unsupported_profile"],
  ];
  for (const [text, code] of cases) {
    const result = parseReference(text);
    assert.equal(result.ok ? undefined : result.error.code, code, text);
  }
});
