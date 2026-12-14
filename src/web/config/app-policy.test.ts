// The demo calibration (docs/h3-1-calibration.md) as the app applies it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { FingerprintSet, TileDescriptor } from "#contract";
import { compareFingerprints, compareVisualOnly } from "#engine";
import { createLocalSigner, createManifest } from "#registry";
import { LEGACY_POLICY, signLegacyManifest } from "../../../tests/fixtures/legacy-manifest.ts";
import { APP_POLICY, APP_PROFILE, SEARCH_MAX_HAMMING } from "./app-config.ts";
import { serializeBundle, verifyBundle } from "../index/bundle.ts";

const tile: Omit<TileDescriptor, "index"> = {
  structureHash: "0000000000000000",
  meanRgb: [100, 100, 100],
  stdRgb: [10, 10, 10],
  lumaVariance: 100,
};

/** A 64-region set whose first region carries the change. */
function fingerprints(change: Partial<TileDescriptor> = {}): FingerprintSet {
  return {
    profile: APP_PROFILE,
    globalHash: "0123456789abcdef",
    // Field order as the engine writes it, so bundle text can be compared as is.
    tiles: Array.from({ length: 64 }, (_, index) => ({ index, ...tile, ...(index === 0 ? change : {}) })),
  };
}

const bits = (count: number) => ((1n << BigInt(count)) - 1n).toString(16).padStart(16, "0");

function firstRegion(change: Partial<TileDescriptor>) {
  const result = compareVisualOnly({ query: fingerprints(change), reference: fingerprints(), policy: APP_POLICY });
  assert.ok(result.ok && result.value.visual);
  return result.value.visual.regions[0]!.status;
}

test("a region differs only above structure distance 20 or color delta 4", () => {
  const same = "no_difference_detected";
  const differs = "difference_detected";
  assert.equal(firstRegion({}), same);
  assert.equal(firstRegion({ structureHash: bits(20) }), same);
  assert.equal(firstRegion({ structureHash: bits(21) }), differs);
  assert.equal(firstRegion({ meanRgb: [104, 100, 100] }), same);
  assert.equal(firstRegion({ meanRgb: [100, 95, 100] }), differs);
  assert.equal(firstRegion({ stdRgb: [10, 10, 14] }), same);
  assert.equal(firstRegion({ stdRgb: [15, 10, 10] }), differs);
});

test("old and new references verify, and each is judged by the policy applied to it", async () => {
  const signer = createLocalSigner(new Uint8Array(32).fill(7));
  const created = await createManifest({ fingerprints: fingerprints(), signer });
  assert.ok(created.ok);
  assert.equal("policy" in created.value.payload, false);

  // Color delta 8: below the first signed threshold of 12, above the current 4.
  const query = fingerprints({ meanRgb: [108, 100, 100] });
  for (const manifest of [await signLegacyManifest(fingerprints(), signer), created.value]) {
    const text = serializeBundle({ manifest });
    const verified = await verifyBundle(text);
    assert.ok(verified.ok);
    const { reference } = verified.value;
    assert.equal(serializeBundle({ manifest: reference.manifest }), text);
    assert.equal(reference.manifest.registrationId, manifest.registrationId);

    for (const [policy, status] of [
      [LEGACY_POLICY, "no_differences_detected"],
      [APP_POLICY, "differences_detected"],
    ] as const) {
      const compared = compareFingerprints({ query, reference, policy });
      assert.ok(compared.ok && compared.value.visual);
      assert.equal(compared.value.visual.status, status);
      assert.deepEqual(compared.value.policy, policy);
    }
  }
});

test("the committed evaluation policy is the app policy with the search cutoff as its global limit", () => {
  const file = new URL("../../../docs/h3-1-eval-policy.json", import.meta.url);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
    ...APP_POLICY,
    globalMaxHamming: SEARCH_MAX_HAMMING,
  });
});
