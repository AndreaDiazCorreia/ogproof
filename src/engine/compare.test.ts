// Hand-written descriptors with arbitrary test thresholds; none are calibrated values.
import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ComparisonPolicy,
  ComparisonResult,
  FingerprintSet,
  GridSize,
  Result,
  TileDescriptor,
  VerifiedReference,
} from "#contract";
import { compareFingerprints, compareVisualOnly, createProfile, inspectRegions, measureGlobalDistance } from "#engine";

const GRIDS: readonly GridSize[] = [4, 8, 16];
const ZERO = "0000000000000000";

const POLICY: ComparisonPolicy = {
  id: "ogproof-comparison",
  version: 1,
  decisionRule: "structure-or-color-v1",
  globalMaxHamming: 4,
  structureMaxHamming: 3,
  meanColorMaxDelta: 10,
  stdColorMaxDelta: 5,
  flatVarianceThreshold: 100,
};

const TILE: Omit<TileDescriptor, "index"> = {
  structureHash: ZERO,
  meanRgb: [100, 100, 100],
  stdRgb: [20, 20, 20],
  lumaVariance: 400,
};

function set(
  size: GridSize = 4,
  changes: Record<number, Partial<TileDescriptor>> = {},
  globalHash = ZERO,
): FingerprintSet {
  const profile = createProfile(size);
  assert.ok(profile.ok);
  return {
    profile: profile.value,
    globalHash,
    tiles: Array.from({ length: size * size }, (_, index) => ({ ...TILE, index, ...changes[index] })),
  };
}

/** `historical` is a policy signed into an older manifest; new ones have none. */
function reference(fingerprints = set(), historical?: ComparisonPolicy): VerifiedReference {
  return {
    integrity: "valid",
    manifest: {
      registrationId: "0".repeat(64),
      signature: "",
      tiles: fingerprints.tiles,
      payload: {
        format: "ogproof/v1",
        profile: fingerprints.profile,
        ...(historical && { policy: historical }),
        globalHash: fingerprints.globalHash,
        merkleRoot: "0".repeat(64),
        signatureAlgorithm: "ML-DSA-44",
        publicKey: "",
      },
    },
  };
}

function valueOf<T>(result: Result<T>): T {
  assert.ok(result.ok, result.ok ? undefined : result.error.message);
  return result.value;
}

const errorCode = (result: Result<unknown>) => (result.ok ? undefined : result.error.code);

const compare = (query: FingerprintSet, ref = set(), policy = POLICY) =>
  valueOf(compareVisualOnly({ query, reference: ref, policy }));

function visualOf(result: ComparisonResult) {
  assert.ok(result.visual);
  return result.visual;
}

const region = (query: Partial<TileDescriptor>, ref: Partial<TileDescriptor> = {}) =>
  visualOf(compare(set(4, { 0: query }), set(4, { 0: ref }))).regions[0]!;

test("search distance validates the same inputs as inspection without applying the policy cutoff", () => {
  const input = { query: set(4, {}, "ffffffffffffffff"), reference: reference(), policy: POLICY };
  assert.equal(valueOf(measureGlobalDistance(input)), 64);
  for (const invalid of [
    { ...input, query: set(8) },
    { ...input, query: set(4, {}, "invalid") },
    { ...input, policy: { ...POLICY, version: 0 } },
    { ...input, reference: reference({ ...set(), tiles: [] }) },
  ]) {
    const distance = measureGlobalDistance(invalid);
    assert.ok(!distance.ok);
    assert.deepEqual(distance, inspectRegions(invalid));
  }
});

test("computes global Hamming distance from known hashes", () => {
  const cases: readonly [string, string, number][] = [
    [ZERO, ZERO, 0],
    ["0000000000000001", ZERO, 1],
    ["8000000000000000", ZERO, 1],
    ["ffffffffffffffff", ZERO, 64],
    ["0123456789abcdef", "fedcba9876543210", 64],
  ];
  const policy = { ...POLICY, globalMaxHamming: 64 };
  for (const [a, b, distance] of cases) {
    assert.equal(compare(set(4, {}, a), set(4, {}, b), policy).globalDistance, distance);
  }
});

test("computes structure Hamming distance including the most significant bit", () => {
  for (const [hash, distance] of [
    ["0000000000000001", 1],
    ["8000000000000000", 1],
    ["ffffffffffffffff", 64],
  ] as const) {
    assert.equal(region({ structureHash: hash }).structureDistance, distance);
  }
});

test("applies the global threshold as <= and skips the map outside it", () => {
  const at = compare(set(4, {}, "000000000000000f"));
  assert.equal(at.eligibility, "within_threshold");
  assert.equal(at.globalDistance, 4);

  // Tiles differ too, but none may be reported.
  const above = compare(set(4, { 0: { meanRgb: [0, 0, 0] } }, "000000000000001f"));
  assert.deepEqual(above, { eligibility: "outside_threshold", policy: POLICY, globalDistance: 5, visual: null });
});

test("requires strictly greater structure distance", () => {
  assert.equal(region({ structureHash: "0000000000000007" }).status, "no_difference_detected");
  assert.equal(region({ structureHash: "000000000000000f" }).status, "difference_detected");
});

test("uses the largest absolute channel delta of mean and std, strictly greater", () => {
  for (let channel = 0; channel < 3; channel++) {
    for (const sign of [1, -1]) {
      const shifted = (base: number, delta: number) => {
        const tuple: [number, number, number] = [base, base, base];
        tuple[channel] = base + sign * delta;
        return tuple;
      };
      const meanAt = region({ meanRgb: shifted(100, 10) });
      assert.equal(meanAt.meanColorDistance, 10);
      assert.equal(meanAt.status, "no_difference_detected");
      const meanAbove = region({ meanRgb: shifted(100, 11) });
      assert.equal(meanAbove.meanColorDistance, 11);
      assert.equal(meanAbove.status, "difference_detected");

      const stdAt = region({ stdRgb: shifted(20, 5) });
      assert.equal(stdAt.stdColorDistance, 5);
      assert.equal(stdAt.status, "no_difference_detected");
      const stdAbove = region({ stdRgb: shifted(20, 6) });
      assert.equal(stdAbove.stdColorDistance, 6);
      assert.equal(stdAbove.status, "difference_detected");
    }
  }
});

test("uses structure only when both variances are strictly above the flat threshold", () => {
  const structureHash = "ffffffffffffffff";
  for (const [query, ref] of [
    [100, 400],
    [400, 100],
    [0, 0],
  ] as const) {
    const flat = region({ structureHash, lumaVariance: query }, { lumaVariance: ref });
    assert.equal(flat.status, "inconclusive");
    assert.equal(flat.structureDistance, 64);
  }
  const textured = region({ structureHash, lumaVariance: 100.01 }, { lumaVariance: 100.01 });
  assert.equal(textured.status, "difference_detected");
});

test("color overrides flatness and every metric is still reported", () => {
  const flat = region(
    { structureHash: "0000000000000003", meanRgb: [130, 100, 100], stdRgb: [20, 22, 20], lumaVariance: 0 },
    { lumaVariance: 0 },
  );
  assert.equal(flat.status, "difference_detected");
  assert.equal(flat.structureDistance, 2);
  assert.equal(flat.meanColorDistance, 30);
  assert.equal(flat.stdColorDistance, 2);
});

test("aggregates differences first, then inconclusive, then none", () => {
  const changed = { meanRgb: [200, 100, 100] } as const;
  const flat = { lumaVariance: 0 };
  assert.equal(visualOf(compare(set())).status, "no_differences_detected");
  assert.equal(visualOf(compare(set(4, { 3: flat }))).status, "inconclusive");
  const both = visualOf(compare(set(4, { 3: flat, 9: changed })));
  assert.equal(both.status, "differences_detected");
  assert.equal(both.regions[3]!.status, "inconclusive");
  assert.equal(both.regions[9]!.status, "difference_detected");
});

for (const size of GRIDS) {
  test(`returns row-major normalized boxes on the ${size} x ${size} grid`, () => {
    const index = size + 2;
    const { regions } = visualOf(
      compare(set(size, { [index]: { meanRgb: [0, 0, 0] } }), set(size)),
    );
    assert.equal(regions.length, size * size);
    assert.deepEqual(
      regions.filter((r) => r.status === "difference_detected").map((r) => r.index),
      [index],
    );
    const side = 1 / size;
    assert.deepEqual(regions[0]!.box, { x: 0, y: 0, width: side, height: side });
    assert.deepEqual(regions[size - 1]!.box, { x: 1 - side, y: 0, width: side, height: side });
    assert.deepEqual(regions[index]!.box, { x: 2 * side, y: side, width: side, height: side });
    assert.deepEqual(regions.at(-1)!.box, { x: 1 - side, y: 1 - side, width: side, height: side });
  });
}

test("contract entry point matches the visual-only comparison", () => {
  const query = set(8, { 5: { structureHash: "ffffffffffffffff" } }, "0000000000000003");
  assert.deepEqual(
    compareFingerprints({ query, reference: reference(set(8)), policy: { ...POLICY } }),
    compareVisualOnly({ query, reference: set(8), policy: POLICY }),
  );
});

test("rejects mismatched grids and profiles", () => {
  assert.equal(
    errorCode(compareVisualOnly({ query: set(8), reference: set(4), policy: POLICY })),
    "unsupported_profile",
  );
  assert.equal(
    errorCode(compareFingerprints({ query: set(16), reference: reference(set(8)), policy: POLICY })),
    "unsupported_profile",
  );
  const altered = { ...set(), profile: { ...set().profile, version: 2 as 1 } };
  assert.equal(
    errorCode(compareVisualOnly({ query: altered, reference: set(), policy: POLICY })),
    "unsupported_profile",
  );
});

test("one reference is judged by the policy given, which each result names", () => {
  const query = set(4, { 0: { meanRgb: [106, 100, 100] } });
  const strict: ComparisonPolicy = { ...POLICY, version: 2, meanColorMaxDelta: 4 };
  const lenient: ComparisonPolicy = { ...POLICY, version: 3, meanColorMaxDelta: 8 };
  // A signed historical policy, however permissive or strict, changes nothing.
  for (const historical of [
    undefined,
    { ...POLICY, meanColorMaxDelta: 0, globalMaxHamming: 0 },
    { ...POLICY, meanColorMaxDelta: 255, globalMaxHamming: 64 },
  ]) {
    const ref = reference(set(), historical);
    for (const [policy, status] of [
      [strict, "differences_detected"],
      [lenient, "no_differences_detected"],
    ] as const) {
      const compared = valueOf(compareFingerprints({ query, reference: ref, policy }));
      assert.equal(visualOf(compared).status, status);
      assert.deepEqual(compared.policy, policy);
      const inspected = valueOf(inspectRegions({ query, reference: ref, policy }));
      assert.equal(inspected.status, status);
      assert.deepEqual(inspected.policy, policy);
    }
  }
});

test("a result keeps the values that produced it", () => {
  const policy = { ...POLICY };
  const compared = valueOf(compareVisualOnly({ query: set(), reference: set(), policy }));
  const inspected = valueOf(inspectRegions({ query: set(), reference: reference(), policy }));
  policy.structureMaxHamming = 64;
  assert.deepEqual([compared.policy, inspected.policy], [POLICY, POLICY]);
});

test("rejects invalid local policy values", () => {
  const invalid: readonly object[] = [
    { id: "other" },
    { decisionRule: "other" },
    { version: 0 },
    { version: 1.5 },
    { globalMaxHamming: 65 },
    { globalMaxHamming: -1 },
    { structureMaxHamming: 1.5 },
    { meanColorMaxDelta: NaN },
    { meanColorMaxDelta: 256 },
    { stdColorMaxDelta: -0.1 },
    { stdColorMaxDelta: "5" },
    { flatVarianceThreshold: Infinity },
    { flatVarianceThreshold: 16256.5 },
    { extra: 1 },
  ];
  for (const change of invalid) {
    const policy = { ...POLICY, ...change } as ComparisonPolicy;
    assert.equal(errorCode(compareVisualOnly({ query: set(), reference: set(), policy })), "unsupported_policy");
    assert.equal(errorCode(compareFingerprints({ query: set(), reference: reference(), policy })), "unsupported_policy");
    assert.equal(errorCode(inspectRegions({ query: set(), reference: reference(), policy })), "unsupported_policy");
  }
});

test("rejects malformed fingerprints on either side", () => {
  const good = set();
  const withTiles = (tiles: unknown) => ({ ...good, tiles });
  const withTile = (change: object) =>
    withTiles(good.tiles.map((tile, i) => (i === 2 ? { ...tile, ...change } : tile)));
  const sparse = [...good.tiles];
  delete sparse[15];
  const malformed: readonly unknown[] = [
    null,
    { ...good, globalHash: "0".repeat(15) },
    { ...good, globalHash: "A".repeat(16) },
    { ...good, globalHash: 0 },
    { ...good, extra: true },
    withTiles(good.tiles.slice(1)),
    withTiles([...good.tiles, good.tiles[0]]),
    withTiles(sparse),
    withTiles([...good.tiles].reverse()),
    withTile({ index: 3 }),
    withTile({ structureHash: "g".repeat(16) }),
    withTile({ meanRgb: [1, 2] }),
    withTile({ meanRgb: [1, 2, NaN] }),
    withTile({ meanRgb: [1, 2, 256] }),
    withTile({ stdRgb: [-1, 2, 3] }),
    withTile({ stdRgb: [1.5, 2, 3] }),
    withTile({ lumaVariance: NaN }),
    withTile({ lumaVariance: -1 }),
    withTile({ lumaVariance: 16256.5 }),
    withTile({ extra: 1 }),
  ];
  for (const value of malformed) {
    const bad = value as FingerprintSet;
    assert.equal(errorCode(compareVisualOnly({ query: bad, reference: good, policy: POLICY })), "invalid_fingerprint");
    assert.equal(errorCode(compareVisualOnly({ query: good, reference: bad, policy: POLICY })), "invalid_fingerprint");
  }
  assert.equal(
    errorCode(
      compareFingerprints({
        query: good,
        reference: reference(withTile({ lumaVariance: NaN }) as FingerprintSet),
        policy: POLICY,
      }),
    ),
    "invalid_fingerprint",
  );
});

test("rejects a reference that is not marked verified", () => {
  for (const bad of [undefined, {}, set(), { ...reference(), integrity: "invalid" }]) {
    const result = compareFingerprints({
      query: set(),
      reference: bad as unknown as VerifiedReference,
      policy: POLICY,
    });
    assert.equal(errorCode(result), "invalid_manifest");
  }
});

const inspect = (query = set(), ref = reference(), policy = POLICY) =>
  inspectRegions({ query, reference: ref, policy });

test("inspection measures every region beyond the global cutoff", () => {
  const query = set(8, { 5: { meanRgb: [0, 0, 0] } }, "ffffffffffffffff");
  const ref = reference(set(8));
  const inspected = valueOf(inspect(query, ref));
  assert.equal(inspected.globalDistance, 64);
  assert.equal(inspected.exceedsGlobalThreshold, true);
  assert.equal(inspected.status, "differences_detected");
  assert.deepEqual(inspected.policy, POLICY);
  assert.equal(inspected.regions.length, 64);
  assert.equal(inspected.regions[5]!.meanColorDistance, 100);
  // The search operation keeps its gate.
  assert.deepEqual(valueOf(compareFingerprints({ query, reference: ref, policy: POLICY })), {
    eligibility: "outside_threshold",
    policy: POLICY,
    globalDistance: 64,
    visual: null,
  });
});

test("inspection measures regions exactly as the contract operation does", () => {
  const query = set(4, {
    1: { meanRgb: [0, 0, 0] },
    2: { structureHash: "ffffffffffffffff" },
    3: { lumaVariance: 0 },
  });
  const inspected = valueOf(inspect(query));
  const visual = visualOf(valueOf(compareFingerprints({ query, reference: reference(), policy: POLICY })));
  assert.equal(inspected.exceedsGlobalThreshold, false);
  assert.equal(inspected.status, visual.status);
  assert.deepEqual(
    inspected.regions.map(({ structureReliable: _reliable, exceeds: _exceeds, ...shared }) => shared),
    visual.regions,
  );
});

test("inspection reports unreliable structure even when color settles the status", () => {
  const changes = { structureHash: "ffffffffffffffff", meanRgb: [130, 100, 100], lumaVariance: 100 } as const;
  const [flat, textured] = valueOf(
    inspect(set(4, { 0: changes, 1: { ...changes, lumaVariance: 101 } })),
  ).regions;
  assert.equal(flat!.status, "difference_detected");
  assert.equal(flat!.structureReliable, false);
  assert.deepEqual(flat!.exceeds, { structure: false, meanColor: true, stdColor: false });
  assert.equal(textured!.structureReliable, true);
  assert.deepEqual(textured!.exceeds, { structure: true, meanColor: true, stdColor: false });
});

/** Region 1 is flat: its structure is unreliable on both sides. */
const WITH_FLAT = { 1: { lumaVariance: 0 } } as const;

test("identical fingerprints are flagged equal without changing reliability or status", () => {
  const textured = valueOf(inspect());
  assert.equal(textured.fingerprintsEqual, true);
  assert.equal(textured.status, "no_differences_detected");

  const query = set(4, WITH_FLAT);
  const ref = reference(set(4, WITH_FLAT));
  const flat = valueOf(inspect(query, ref));
  assert.equal(flat.fingerprintsEqual, true);
  assert.equal(flat.status, "inconclusive");
  assert.equal(flat.regions[1]!.structureReliable, false);
  assert.equal(flat.regions[1]!.status, "inconclusive");
  // The contract operation reports exactly what it did before.
  const visual = visualOf(valueOf(compareFingerprints({ query, reference: ref, policy: POLICY })));
  assert.equal(visual.status, "inconclusive");
  assert.deepEqual(Object.keys(visual), ["status", "regions"]);
});

test("any single fingerprint field breaks equality, even where no measurement moves", () => {
  const changes: readonly Partial<TileDescriptor>[] = [
    { structureHash: "0000000000000001" },
    { lumaVariance: 0.25 },
    ...[0, 1, 2].flatMap((channel) => {
      const nudged = (base: number): [number, number, number] => {
        const tuple: [number, number, number] = [base, base, base];
        tuple[channel] = base + 1;
        return tuple;
      };
      return [{ meanRgb: nudged(100) }, { stdRgb: nudged(20) }];
    }),
  ];
  const ref = reference(set(4, WITH_FLAT));
  // Once in a textured region and once in the flat one, whose hash is otherwise ignored.
  for (const index of [0, 1]) {
    for (const change of changes) {
      const query = set(4, { ...WITH_FLAT, [index]: { ...(index === 1 ? WITH_FLAT[1] : {}), ...change } });
      const inspected = valueOf(inspect(query, ref));
      assert.equal(inspected.fingerprintsEqual, false, `tile ${index}: ${JSON.stringify(change)}`);
      assert.ok(inspected.regions.every((region) => region.status !== "difference_detected"));
    }
  }
  const globalOnly = valueOf(inspect(set(4, WITH_FLAT, "0000000000000001"), ref));
  assert.equal(globalOnly.fingerprintsEqual, false);
  assert.ok(globalOnly.regions.every((region) => region.structureDistance === 0));
});

test("inspection keeps every trust precondition", () => {
  assert.equal(
    errorCode(inspect(set(), { ...reference(), integrity: "invalid" as "valid" })),
    "invalid_manifest",
  );
  assert.equal(errorCode(inspect(set(16), reference(set(8)))), "unsupported_profile");
  assert.equal(
    errorCode(inspect(set(), reference(), { ...POLICY, globalMaxHamming: 65 })),
    "unsupported_policy",
  );
  assert.equal(errorCode(inspect({ ...set(), globalHash: "0" })), "invalid_fingerprint");
});

test("does not mutate its inputs", () => {
  const query = set(4, { 1: { meanRgb: [0, 0, 0] } });
  const ref = reference();
  const policy = { ...POLICY };
  const before = structuredClone({ query, ref, policy });
  compareFingerprints({ query, reference: ref, policy });
  assert.deepEqual({ query, ref, policy }, before);
});
