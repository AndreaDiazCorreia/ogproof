// The demo calibration (docs/h3-1-calibration.md) as the app applies it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { ComparisonPolicy, FingerprintSet, Manifest, TileDescriptor } from "#contract";
import { compareVisualOnly } from "#engine";
import { createLocalSigner, createManifest } from "#registry";
import { APP_POLICY, APP_PROFILE, SEARCH_MAX_HAMMING } from "./app-config.ts";
import { serializeBundle, verifyBundle } from "./bundle.ts";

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
    tiles: Array.from({ length: 64 }, (_, index) => ({ ...tile, index, ...(index === 0 ? change : {}) })),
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

test("a version 1 bundle is unsupported, and registering again under version 2 verifies", async () => {
  const version1: ComparisonPolicy = {
    id: "ogproof-comparison",
    version: 1,
    decisionRule: "structure-or-color-v1",
    globalMaxHamming: 12,
    structureMaxHamming: 10,
    meanColorMaxDelta: 12,
    stdColorMaxDelta: 12,
    flatVarianceThreshold: 25,
  };
  const sign = async (policy: ComparisonPolicy): Promise<Manifest> => {
    const signed = await createManifest({
      fingerprints: fingerprints(),
      policy,
      signer: createLocalSigner(new Uint8Array(32).fill(7)),
    });
    assert.ok(signed.ok);
    return signed.value;
  };
  const verify = async (policy: ComparisonPolicy) => verifyBundle(serializeBundle({ manifest: await sign(policy) }));

  assert.equal(APP_POLICY.version, 2);
  const old = await verify(version1);
  assert.equal(old.ok ? "valid" : old.error.code, "unsupported_policy");
  assert.ok((await verify(APP_POLICY)).ok);
  // The version alone is enough to reject, with otherwise identical values.
  const relabelled = await verify({ ...APP_POLICY, version: 1 });
  assert.equal(relabelled.ok ? "valid" : relabelled.error.code, "unsupported_policy");
});

test("the committed evaluation policy is the app policy with the search cutoff as its global limit", () => {
  const file = new URL("../../docs/h3-1-eval-policy.json", import.meta.url);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
    ...APP_POLICY,
    globalMaxHamming: SEARCH_MAX_HAMMING,
  });
});
