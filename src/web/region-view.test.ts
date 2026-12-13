import assert from "node:assert/strict";
import { test } from "node:test";
import type { RegionMeasurement } from "#engine";
import { APP_POLICY } from "./app-config.ts";
import {
  describeRegion,
  heatColor,
  moveInGrid,
  overlayFor,
  regionCounts,
  summarizeRegion,
  VIEW_MODES,
} from "./region-view.ts";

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
  assert.deepEqual(overlayFor(flat, "structure"), { strength: null, structureMissing: true });
  const color = overlayFor(flat, "color");
  assert.deepEqual(color, { strength: Math.sqrt(51 / 255), structureMissing: false });
  // The unusable hash distance does not raise the combined shade.
  assert.deepEqual(overlayFor(flat, "combined"), { strength: color.strength, structureMissing: true });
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
