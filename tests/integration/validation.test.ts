import assert from "node:assert/strict";
import { test } from "node:test";
import type { FingerprintSet } from "#contract";
import { createProfile, validateFingerprintSet, validatePolicy } from "#engine";
import { checkManifestIntegrity, createLocalSigner, createManifest, supportedProfile } from "#registry";
import { LEGACY_POLICY, signLegacyManifest } from "../fixtures/legacy-manifest.ts";
import { fingerprints } from "../fixtures/manifests.ts";

const signer = createLocalSigner(new Uint8Array(32).fill(7));

test("engine and registry agree on every supported processing profile", async () => {
  for (const size of [4, 8, 16] as const) {
    const profile = createProfile(size);
    assert.ok(profile.ok);
    assert.deepEqual(profile.value, supportedProfile(size));
    const set = { ...fingerprints(size), profile: profile.value };
    assert.ok(validateFingerprintSet(set).ok);
    assert.ok((await createManifest({ fingerprints: set, signer })).ok);
  }
});

test("engine and registry reject changed profiles and non-plain objects", async () => {
  const base = fingerprints();
  const { profile } = base;
  const custom = Object.setPrototypeOf({ ...profile }, { inherited: true });
  for (const changed of [custom, { ...profile, extra: true }, { ...profile, resize: { ...profile.resize, width: 513 } }]) {
    const set = { ...base, profile: changed };
    const engine = validateFingerprintSet(set);
    const registry = await createManifest({ fingerprints: set, signer });
    for (const result of [engine, registry]) {
      assert.equal(result.ok ? "accepted" : result.error.code, "unsupported_profile");
    }
  }
  const customSet = Object.setPrototypeOf({ ...base }, { inherited: true });
  assert.ok(!validateFingerprintSet(customSet).ok);
  assert.ok(!(await createManifest({ fingerprints: customSet, signer })).ok);
});

test("engine and registry reject the same malformed descriptors before signing", async () => {
  const base = fingerprints();
  const tile = base.tiles[0]!;
  const sparse = [0, 1, 2];
  delete sparse[1];
  for (const change of [
    { meanRgb: sparse },
    { stdRgb: sparse },
    { meanRgb: [256, 0, 0] },
    { stdRgb: [-1, 0, 0] },
    { lumaVariance: 16256.26 },
    { structureHash: "invalid" },
    { index: 1 },
    { extra: true },
  ]) {
    const set = { ...base, tiles: [{ ...tile, ...change }, ...base.tiles.slice(1)] } as FingerprintSet;
    const engine = validateFingerprintSet(set);
    const registry = await createManifest({ fingerprints: set, signer });
    for (const result of [engine, registry]) {
      assert.equal(result.ok ? "accepted" : result.error.code, "invalid_fingerprint");
    }
  }
});

test("local and historically signed policies share the same validation limits", async () => {
  for (const [patch, valid] of [
    [{ globalMaxHamming: 64, structureMaxHamming: 0, meanColorMaxDelta: 255, flatVarianceThreshold: 16256.25 }, true],
    [{ version: 0 }, false],
    [{ globalMaxHamming: 65 }, false],
    [{ structureMaxHamming: 0.5 }, false],
    [{ meanColorMaxDelta: -1 }, false],
    [{ stdColorMaxDelta: 256 }, false],
    [{ flatVarianceThreshold: 16256.26 }, false],
    [{ extra: 1 }, false],
  ] as const) {
    const policy = { ...LEGACY_POLICY, ...patch };
    const manifest = await signLegacyManifest(fingerprints(), signer, policy);
    for (const result of [validatePolicy(policy), checkManifestIntegrity(manifest)]) {
      assert.equal(result.ok, valid, JSON.stringify(patch));
      if (!result.ok) assert.equal(result.error.code, "unsupported_policy");
    }
  }
});
