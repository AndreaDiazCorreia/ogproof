import assert from "node:assert/strict";
import { test } from "node:test";
import type { RegionMeasurement } from "#engine";
import { APP_POLICY } from "./app-config.ts";
import {
  createRegionView,
  describeGlobal,
  describeRegion,
  heatColor,
  moveInGrid,
  OPACITY,
  overlayFor,
  regionCounts,
  regionReadings,
  summarizeRegion,
  summarizeResult,
  VIEW_MODES,
  viewNote,
} from "./region-view.ts";
import type { RegionViewState } from "./region-view.ts";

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

test("structure stays unavailable in a flat region that differs in color", () => {
  const flat = region(
    { structureReliable: false, structureDistance: 64, meanColorDistance: 51, status: "difference_detected" },
    { meanColor: true },
  );
  assert.deepEqual(overlayFor(flat, "structure"), {
    strength: null,
    structureMissing: true,
    differs: false,
  });
  const color = overlayFor(flat, "color");
  assert.deepEqual(color, { strength: Math.sqrt(51 / 255), structureMissing: false, differs: true });
  // The unusable hash distance does not raise the combined shade.
  assert.deepEqual(overlayFor(flat, "combined"), {
    strength: color.strength,
    structureMissing: true,
    differs: true,
  });
  assert.equal(summarizeRegion(flat), "Color above threshold; structure unavailable");
  assert.equal(
    summarizeRegion(region({ structureReliable: false })),
    "Color below thresholds; structure unavailable",
  );
});

test("heat color is clear at zero and denser for larger values", () => {
  assert.equal(heatColor(0), "hsl(60 100% 45% / 0.000)");
  assert.equal(heatColor(0.2), "hsl(48 100% 45% / 0.150)");
  assert.equal(heatColor(1), "hsl(0 100% 45% / 0.750)");
});

test("the summary follows threshold crossings, not magnitudes", () => {
  const large = { structureDistance: 60, meanColorDistance: 200 };
  assert.equal(summarizeRegion(region(large)), "Below thresholds");
  assert.equal(summarizeRegion(region(large, { meanColor: true })), "Mostly color");
  assert.equal(summarizeRegion(region(large, { stdColor: true })), "Mostly color");
  assert.equal(summarizeRegion(region(large, { structure: true })), "Mostly structure");
  assert.equal(
    summarizeRegion(region(large, { structure: true, meanColor: true })),
    "Both color and structure above thresholds",
  );
});

const inspection = {
  globalDistance: 0,
  exceedsGlobalThreshold: false,
  policy: APP_POLICY,
  status: "differences_detected",
  fingerprintsEqual: false,
  regions: [
    region({ status: "difference_detected", meanColorDistance: 13 }, { meanColor: true }),
    region({ status: "difference_detected", structureDistance: 11 }, { structure: true }),
    region({ status: "inconclusive", structureReliable: false }),
    region({ structureDistance: 2 }),
  ],
} as const;

test("details report each measurement against the signed thresholds", () => {
  const values = new Map(describeRegion(inspection.regions[0], inspection));
  assert.equal(values.get("Structure distance"), "0 of 64 bits, not above the threshold of 10");
  assert.equal(values.get("Largest mean RGB channel delta"), "13 of 255, above the threshold of 12");
  assert.equal(values.get("Largest standard deviation RGB delta"), "0 of 255, not above the threshold of 12");
  assert.match(values.get("Structural reliability")!, /^Reliable/);
  const flat = new Map(describeRegion(inspection.regions[2], inspection));
  assert.match(flat.get("Structure distance")!, /^Unavailable/);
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

test("structure is counted over assessable regions, color over all, with the overlap stated", () => {
  const summary = summarizeResult(inspection);
  assert.equal(`${summary.headline} ${summary.context}`, "Differences detected relative to the reference");
  assert.equal(summary.brief, "Structure unavailable: 1");
  assert.equal(summary.structure, "Structure differs in 1 of 3 assessable regions");
  assert.equal(summary.color, "Color differs in 1 of 4 regions");
  assert.equal(summary.note, "Structure unavailable in 1 region (too little texture).");

  const both = region({}, { structure: true, meanColor: true });
  const overlapping = summarizeResult({ ...inspection, regions: [both] });
  assert.match(overlapping.note, /1 region differs in both, so the counts overlap/);
  assert.equal(overlapping.brief, "In both counts: 1");
  const flat = region({ structureReliable: false });
  assert.equal(
    summarizeResult({ ...inspection, status: "inconclusive", regions: [flat] }).structure,
    "Structure could not be assessed (0 of 1 regions assessable)",
  );
});

test("global agreement is matching bits, shown with the raw distance and cutoff", () => {
  const near = new Map(describeGlobal({ ...inspection, globalDistance: 1 }).rows);
  assert.equal(
    near.get("Global fingerprint agreement"),
    "98.4% (matching bits, not percentage of image unchanged)",
  );
  const far = describeGlobal({ ...inspection, globalDistance: 16, exceedsGlobalThreshold: true });
  assert.match(new Map(far.rows).get("Global fingerprint agreement")!, /^75% /);
  assert.equal(new Map(far.rows).get("Global distance"), "16 of 64 bits");
  assert.equal(new Map(far.rows).get("Search cutoff"), "12 bits");
  assert.match(far.note, /above the search cutoff.*every region is still compared/);
});

test("a view says which differences it leaves unmarked", () => {
  assert.equal(
    viewNote(inspection, "structure"),
    "1 region with color differences only is not marked in this view.",
  );
  assert.equal(
    viewNote(inspection, "color"),
    "1 region with structure differences only is not marked in this view.",
  );
  assert.equal(viewNote(inspection, "combined"), "");
});

test("readings give each measurement its threshold, and no value for missing structure", () => {
  const [structure, color] = regionReadings(inspection.regions[1], inspection);
  assert.equal(structure!.text, "11 of 64 bits differ");
  assert.equal(structure!.context, "Above the threshold of 10");
  assert.equal(color!.context, "Not above the threshold of 12");
  const [missing] = regionReadings(inspection.regions[2], inspection);
  assert.equal(missing!.value, null);
  assert.match(missing!.context, /does not mean unchanged/);
  const split = { ...inspection, policy: { ...APP_POLICY, stdColorMaxDelta: 8 } };
  const [, mixed] = regionReadings(inspection.regions[0], split);
  assert.equal(mixed!.threshold, null);
  assert.equal(mixed!.context, "Above the thresholds (mean 12, standard deviation 8)");
});

const flatRegion = region({ status: "inconclusive", structureReliable: false });
const exact = {
  ...inspection,
  status: "inconclusive",
  fingerprintsEqual: true,
  regions: [region(), flatRegion],
} as const;

test("equal fingerprints read as a match, with no hatching and the limits kept in detail", () => {
  const summary = summarizeResult(exact);
  assert.equal(summary.headline, "Fingerprint matches");
  assert.deepEqual([summary.tone, summary.label], ["match", "Exact descriptor match"]);
  assert.equal(summary.context, "All stored descriptors match the reference");
  assert.equal(summary.structure, "2 of 2 region descriptors match");
  assert.deepEqual([summary.color, summary.brief], ["", ""]);
  assert.match(summary.explanation, /does not prove identical files or pixels/);
  assert.equal(summary.note, "Structure was assessable in 1 of 2 regions; 1 has too little texture.");

  for (const mode of VIEW_MODES) {
    const overlay = overlayFor(flatRegion, mode, true);
    assert.deepEqual([overlay.structureMissing, overlay.differs], [false, false]);
  }
  // The measurement stays unavailable; only its marking changes.
  assert.equal(overlayFor(flatRegion, "structure", true).strength, null);
  assert.equal(summarizeRegion(flatRegion, true), "Descriptors match; structure limited (too little texture)");
  assert.equal(summarizeRegion(region(), true), "Descriptors match");
  const [structure] = regionReadings(flatRegion, exact);
  assert.equal(structure!.value, null);
  assert.match(structure!.context, /descriptors match\. This is not a structural assessment/);
  assert.equal(new Map(describeGlobal(exact).rows).get("Inconclusive regions"), "1 of 2");
});

test("without equal fingerprints a flat result stays inconclusive and hatched", () => {
  // No distance moves here: only the flag says the fingerprints differ.
  const nonexact = { ...exact, fingerprintsEqual: false };
  const summary = summarizeResult(nonexact);
  assert.equal(summary.headline, "Inconclusive");
  assert.equal(summary.brief, "Structure unavailable: 1");
  assert.equal(overlayFor(flatRegion, "structure").structureMissing, true);
  assert.equal(overlayFor(flatRegion, "combined").structureMissing, true);
  assert.equal(summarizeRegion(flatRegion), "Color below thresholds; structure unavailable");
  assert.match(regionReadings(flatRegion, nonexact)[0]!.context, /does not mean unchanged/);
});

test("overlay controls: Structure first, preferences kept, hiding reset by a new result", () => {
  const shown: RegionViewState[] = [];
  const view = createRegionView((state) => shown.push(state));
  const last = () => shown.at(-1)!;

  view.hold();
  assert.equal(shown.length, 0, "nothing to hide without a result");
  view.load(inspection);
  assert.equal(last().mode, "structure");
  assert.equal(last().opacity, OPACITY.initial);
  view.setOpacity(0);
  assert.equal(last().opacity, OPACITY.min);
  view.setOpacity(55);
  view.setOpacity(Number.NaN);
  assert.equal(last().opacity, 55);
  view.setMode("combined");

  for (const reset of [() => view.load(inspection), () => view.clear()]) {
    view.load(inspection);
    view.setShown(false);
    view.hold();
    assert.deepEqual([last().shown, last().held], [false, true]);
    reset();
    assert.deepEqual([last().shown, last().held], [true, false]);
    assert.deepEqual([last().mode, last().opacity], ["combined", 55]);
  }

  view.load(inspection);
  view.hold();
  view.release();
  assert.equal(last().held, false);
});
