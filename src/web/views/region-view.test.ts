import assert from "node:assert/strict";
import { test } from "node:test";
import type { RegionMeasurement } from "#engine";
import { APP_POLICY } from "../config/app-config.ts";
import { describeGlobal, describeRegion, regionReadings, regionVerdict, summarizeResult, regionName } from "./region-view.ts";
import { hatchApplies, modeCounts, OPACITY, overlayFor, regionCounts, shadeColor, VIEW_MODES } from "./region-overlay.ts";
import { createRegionView, moveInGrid } from "./region-state.ts";
import type { RegionViewState } from "./region-state.ts";

function region(
  change: Partial<RegionMeasurement> = {},
  exceeds: Partial<RegionMeasurement["exceeds"]> = {},
): RegionMeasurement {
  return {
    index: 0,
    box: { x: 0, y: 0, width: 0.125, height: 0.125 },
    structureDistance: 0,
    meanColorDistance: 0,
    stdColorDistance: 0,
    status: "no_difference_detected",
    structureReliable: true,
    ...change,
    exceeds: { structure: false, meanColor: false, stdColor: false, ...exceeds },
  };
}

const flatRegion = region({ status: "inconclusive", structureReliable: false });

const inspection = {
  globalDistance: 0,
  exceedsGlobalThreshold: false,
  policy: APP_POLICY,
  status: "differences_detected",
  fingerprintsEqual: false,
  regions: [
    region({ status: "difference_detected", meanColorDistance: 13 }, { meanColor: true }),
    region({ status: "difference_detected", structureDistance: 21 }, { structure: true }),
    flatRegion,
    region({ structureDistance: 2 }),
  ],
} as const;

const exact = {
  ...inspection,
  status: "inconclusive",
  fingerprintsEqual: true,
  regions: [region(), flatRegion],
} as const;

const strength = (change: Partial<RegionMeasurement>, mode: (typeof VIEW_MODES)[number]) =>
  overlayFor(region(change), mode).strength;

test("every view is zero at zero and grows with its own measurement", () => {
  for (const mode of VIEW_MODES) {
    assert.equal(strength({}, mode), 0);
    const key = mode === "color" ? "meanColorDistance" : "structureDistance";
    const values = [1, 4, 16, 64].map((value) => strength({ [key]: value }, mode)!);
    assert.ok(values[0]! > 0);
    assert.ok(values.every((value, i) => i === 0 || value > values[i - 1]!));
  }
});

test("uses fixed full scales, not the other regions of the photo", () => {
  assert.equal(strength({ structureDistance: 16 }, "structure"), 0.5);
  assert.equal(strength({ structureDistance: 64 }, "structure"), 1);
  assert.equal(strength({ meanColorDistance: 255 }, "color"), 1);
  assert.equal(strength({ stdColorDistance: 255, meanColorDistance: 3 }, "color"), 1);
});

test("the combined view takes the largest available signal", () => {
  const measured = { structureDistance: 16, meanColorDistance: 51 };
  assert.equal(strength(measured, "combined"), strength(measured, "structure"));
  const colorful = { structureDistance: 1, meanColorDistance: 204 };
  assert.equal(strength(colorful, "combined"), strength(colorful, "color"));
});

test("a flat region keeps its color mark, and is hatched only on request", () => {
  const flat = region(
    { structureReliable: false, structureDistance: 64, meanColorDistance: 51, status: "difference_detected" },
    { meanColor: true },
  );
  assert.deepEqual(overlayFor(flat, "structure"), { strength: null, hatched: false, differs: false });
  assert.equal(overlayFor(flat, "structure", { hatch: true }).hatched, true);
  const color = overlayFor(flat, "color", { hatch: true });
  assert.deepEqual(color, { strength: Math.sqrt(51 / 255), hatched: false, differs: true });
  // The unusable hash distance does not raise the combined shade.
  assert.deepEqual(overlayFor(flat, "combined"), {
    strength: color.strength,
    hatched: false,
    differs: true,
  });
});

test("the shade is one hue, clear at zero and denser for larger values", () => {
  assert.equal(shadeColor(0), "rgb(255 112 48 / 0.000)");
  assert.equal(shadeColor(0.2), "rgb(255 112 48 / 0.150)");
  assert.equal(shadeColor(1), "rgb(255 112 48 / 0.750)");
});

test("a region is described from its threshold crossings, never its magnitudes", () => {
  const large = { structureDistance: 60, meanColorDistance: 200 };
  const phrase = (exceeds: Partial<RegionMeasurement["exceeds"]>) =>
    regionVerdict(region(large, exceeds)).phrase;
  assert.equal(phrase({}), "No differences detected here");
  assert.equal(phrase({ meanColor: true }), "Color differs here");
  assert.equal(phrase({ stdColor: true }), "Color differs here");
  assert.equal(phrase({ structure: true }), "Structure differs here");
  assert.equal(phrase({ structure: true, meanColor: true }), "Structure and color differ here");

  const missing = regionVerdict(flatRegion);
  assert.equal(missing.phrase, "Structure cannot be assessed here");
  assert.match(missing.limit, /does not mean unchanged/);
  assert.deepEqual(regionVerdict(region({ structureReliable: false }, { meanColor: true })), {
    phrase: "Color differs here",
    limit: "Structure cannot be assessed here.",
  });
});

test("details report the underlying values against the applied thresholds", () => {
  const values = new Map(describeRegion(inspection.regions[0], inspection));
  assert.equal(values.get("Largest mean RGB channel delta"), "13 of 255, above the threshold of 4");
  assert.equal(values.get("Largest standard deviation RGB delta"), "0 of 255, not above the threshold of 4");
  assert.match(values.get("Structural reliability")!, /^Reliable/);
  const flat = new Map(describeRegion(inspection.regions[2], inspection));
  assert.match(flat.get("Structural reliability")!, /^Unreliable/);
});

test("counts thresholds and missing structure separately from the shade", () => {
  assert.deepEqual(regionCounts(inspection), {
    total: 4,
    different: 2,
    inconclusive: 1,
    color: 1,
    structure: 1,
    structureUnavailable: 1,
  });
});

test("arrow, Home and End keys stay inside the grid", () => {
  assert.equal(moveInGrid(0, "ArrowRight", 8), 1);
  assert.equal(moveInGrid(0, "ArrowDown", 8), 8);
  assert.equal(moveInGrid(0, "ArrowLeft", 8), 0);
  assert.equal(moveInGrid(0, "ArrowUp", 8), 0);
  assert.equal(moveInGrid(7, "ArrowRight", 8), 7);
  assert.equal(moveInGrid(63, "ArrowDown", 8), 63);
  assert.equal(moveInGrid(11, "Home", 8), 8);
  assert.equal(moveInGrid(11, "End", 8), 15);
  assert.equal(moveInGrid(11, "Tab", 8), null);
});

test("only threshold crossings included in a view are marked", () => {
  const large = region({ structureDistance: 60, meanColorDistance: 200 });
  assert.ok(VIEW_MODES.every((mode) => !overlayFor(large, mode).differs));
  const color = region({}, { stdColor: true });
  assert.deepEqual(VIEW_MODES.map((mode) => overlayFor(color, mode).differs), [false, true, true]);
  const structure = region({}, { structure: true });
  assert.deepEqual(VIEW_MODES.map((mode) => overlayFor(structure, mode).differs), [true, false, true]);
});

test("the single count is the union of both kinds, not their sum", () => {
  const overlapping = {
    ...inspection,
    regions: [
      region({}, { structure: true, meanColor: true }),
      region({}, { structure: true }),
      region({}, { stdColor: true }),
      region(),
    ],
  };
  assert.deepEqual(modeCounts(overlapping), { structure: 2, color: 2, combined: 3 });
  const summary = summarizeResult(overlapping);
  assert.equal(summary.headline, "Differences detected");
  assert.equal(summary.detail, "3 of 4 regions differ from the reference (color in 2, structure in 2)");
  // Each view counts what it outlines, without changing the verdict.
  for (const [mode, signal] of [["structure", "structure"], ["color", "color"]] as const) {
    const view = summarizeResult(overlapping, mode);
    assert.equal(view.headline, "Differences detected");
    assert.equal(view.detail, `2 of 4 regions differ from the reference in ${signal}. 3 flagged in all: see Combined`);
  }
  assert.equal(summary.coverage, "");
  assert.equal(
    summary.note,
    "Structure differs in 2 of 4 assessable regions. Color differs in 2 of 4 regions. 1 region in both is flagged once.",
  );
  assert.equal(summarizeResult(inspection).coverage, "Structure not assessable in 1 of 4 regions");
});

test("structure that could not be assessed anywhere is not reported as zero", () => {
  const allFlat = { ...inspection, status: "inconclusive", regions: [flatRegion, flatRegion] } as const;
  assert.deepEqual(modeCounts(allFlat), { structure: null, color: 0, combined: 0 });
  const summary = summarizeResult(allFlat);
  assert.equal(summary.headline, "Inconclusive");
  assert.equal(summary.detail, "0 of 2 regions differ from the reference");
  assert.equal(summarizeResult(allFlat, "structure").detail, "Structure could not be assessed in any region");
  assert.equal(summary.coverage, "Structure not assessable in any region");
  assert.match(summary.note, /could not be assessed in any of 2 regions/);
});

test("global agreement is matching bits, shown with the raw distance and cutoff", () => {
  const near = new Map(describeGlobal({ ...inspection, globalDistance: 1 }).rows);
  assert.equal(
    near.get("Global fingerprint agreement"),
    "98.4% (matching bits, not percentage of image unchanged)",
  );
  // The engine flag follows the applied policy (12); the screen follows the search cutoff (16).
  const edge = describeGlobal({ ...inspection, globalDistance: 16, exceedsGlobalThreshold: true });
  assert.match(new Map(edge.rows).get("Global fingerprint agreement")!, /^75% /);
  assert.equal(new Map(edge.rows).get("Global distance"), "16 of 64 bits");
  assert.equal(new Map(edge.rows).get("Standard search cutoff"), "16 bits");
  assert.equal(
    new Map(edge.rows).get("Applied comparison policy"),
    "ogproof-comparison version 2 (structure-or-color-v1)",
  );
  assert.equal(
    new Map(edge.rows).get("Applied region thresholds"),
    "Structure above 20 bits, mean color above 4, color standard deviation above 4; structure unassessed at variance 25 or less",
  );
  assert.match(edge.note, /within the standard search cutoff/);
  const far = describeGlobal({ ...inspection, globalDistance: 17, exceedsGlobalThreshold: true });
  assert.match(far.note, /above the standard search cutoff.*every region is still compared/);
});

test("readings give each measurement its threshold, and no value for missing structure", () => {
  const [structure, color] = regionReadings(inspection.regions[1], inspection);
  assert.equal(structure!.text, "21 of 64 bits differ");
  assert.equal(structure!.context, "Above the threshold of 20");
  assert.equal(color!.context, "Not above the threshold of 4");
  const [missing] = regionReadings(inspection.regions[2], inspection);
  assert.equal(missing!.value, null);
  assert.match(missing!.context, /does not mean unchanged/);
  const split = { ...inspection, policy: { ...APP_POLICY, stdColorMaxDelta: 8 } };
  const [, mixed] = regionReadings(inspection.regions[0], split);
  assert.equal(mixed!.threshold, null);
  assert.equal(mixed!.context, "Above the thresholds (mean 4, standard deviation 8)");
});

test("equal fingerprints read as a match, never hatched, with the limits kept in detail", () => {
  const summary = summarizeResult(exact);
  assert.deepEqual([summary.tone, summary.headline], ["match", "Fingerprint matches"]);
  assert.equal(summary.detail, "2 of 2 region descriptors match the reference");
  for (const mode of VIEW_MODES) assert.equal(summarizeResult(exact, mode).detail, summary.detail);
  assert.equal(summary.coverage, "");
  assert.match(summary.explanation, /does not prove identical files or pixels/);
  assert.equal(summary.note, "Structure was assessable in 1 of 2 regions; 1 has too little texture.");

  for (const mode of VIEW_MODES) {
    assert.equal(hatchApplies(exact, mode), false);
    const overlay = overlayFor(flatRegion, mode, { fingerprintsEqual: true, hatch: true });
    assert.deepEqual([overlay.hatched, overlay.differs], [false, false]);
  }
  assert.deepEqual(regionVerdict(flatRegion, true), {
    phrase: "Descriptors match",
    limit: "Too little texture: structure evidence is limited here.",
  });
  assert.deepEqual(regionVerdict(region(), true), { phrase: "Descriptors match", limit: "" });
  const [structure] = regionReadings(flatRegion, exact);
  assert.equal(structure!.value, null);
  assert.match(structure!.context, /descriptors match\. This is not a structural assessment/);
  assert.equal(new Map(describeGlobal(exact).rows).get("Inconclusive regions"), "1 of 2");
});

test("without equal fingerprints a flat result stays inconclusive", () => {
  // No distance moves here: only the flag says the fingerprints differ.
  const nonexact = { ...exact, fingerprintsEqual: false };
  assert.equal(summarizeResult(nonexact).headline, "Inconclusive");
  assert.equal(summarizeResult(nonexact).coverage, "Structure not assessable in 1 of 2 regions");
  assert.equal(regionVerdict(flatRegion).phrase, "Structure cannot be assessed here");
  assert.match(regionReadings(flatRegion, nonexact)[0]!.context, /does not mean unchanged/);
});

function recordedView() {
  const shown: RegionViewState[] = [];
  const view = createRegionView((state) => shown.push(state));
  return { view, shown, last: () => shown.at(-1)! };
}

test("hatching starts off, applies only where structure is missing and stays chosen", () => {
  assert.equal(hatchApplies(inspection, "structure"), true);
  assert.equal(hatchApplies(inspection, "combined"), true);
  assert.equal(hatchApplies(inspection, "color"), false);
  assert.equal(hatchApplies({ ...inspection, regions: [region()] }, "structure"), false);

  const { view, last } = recordedView();
  view.load(inspection);
  assert.equal(last().hatch, false);
  view.setHatch(true);
  view.clear();
  view.load(inspection);
  assert.equal(last().hatch, true);
});

test("a selection survives view changes, closes on request and resets with a new result", () => {
  const { view, shown, last } = recordedView();
  view.load(inspection);
  view.close();
  assert.equal(shown.length, 1, "nothing to close");
  view.select(99);
  assert.equal(last().selected, null);
  view.select(2);
  view.setMode("color");
  view.setHatch(true);
  assert.equal(last().selected, 2);
  view.close();
  assert.equal(last().selected, null);
  view.select(1);
  view.load(inspection);
  assert.equal(last().selected, null);
});

test("overlay controls: Combined and light shading first, hiding reset by a new result", () => {
  const { view, shown, last } = recordedView();
  view.hold();
  assert.equal(shown.length, 0, "nothing to hide without a result");
  view.load(inspection);
  assert.equal(last().mode, "combined");
  assert.equal(last().opacity, 35);
  view.setOpacity(-5);
  assert.equal(last().opacity, OPACITY.min);
  view.setOpacity(55);
  view.setOpacity(Number.NaN);
  assert.equal(last().opacity, 55);
  view.setMode("color");

  for (const reset of [() => view.load(inspection), () => view.clear()]) {
    view.load(inspection);
    view.setShown(false);
    view.hold();
    assert.deepEqual([last().shown, last().held], [false, true]);
    reset();
    assert.deepEqual([last().shown, last().held], [true, false]);
    assert.deepEqual([last().mode, last().opacity], ["color", 55]);
  }

  view.load(inspection);
  view.hold();
  view.release();
  assert.equal(last().held, false);
});

test("regions are named by row and column, counted from 1", () => {
  assert.equal(regionName(region({ index: 0 })), "Region row 1, column 1");
  assert.equal(regionName(region({ index: 10 })), "Region row 2, column 3");
  assert.equal(regionName(region({ index: 5, box: { x: 0, y: 0, width: 0.25, height: 0.25 } })), "Region row 2, column 2");
});
