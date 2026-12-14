// What the Verify screen shows for measured regions, without the DOM. The
// measurements and threshold crossings come from the engine.
import type { RegionalInspection, RegionMeasurement } from "#engine";
import { SEARCH_MAX_HAMMING } from "../config/app-config.ts";
import { colorDiffers, FULL_SCALE, modeCounts, regionCounts } from "./region-overlay.ts";
import type { ViewMode } from "./region-overlay.ts";

/** What a region shows, in words. It follows threshold crossings, never how large they look. */
export function regionVerdict(
  region: RegionMeasurement,
  fingerprintsEqual = false,
): { readonly phrase: string; readonly limit: string } {
  const { structureReliable, exceeds } = region;
  if (fingerprintsEqual) {
    return {
      phrase: "Descriptors match",
      limit: structureReliable ? "" : "Too little texture: structure evidence is limited here.",
    };
  }
  const color = colorDiffers(region);
  if (!structureReliable) {
    return color
      ? { phrase: "Color differs here", limit: "Structure cannot be assessed here." }
      : {
          phrase: "Structure cannot be assessed here",
          limit: "Color is not above its thresholds. This does not mean unchanged.",
        };
  }
  const phrase = exceeds.structure
    ? color
      ? "Structure and color differ here"
      : "Structure differs here"
    : color
      ? "Color differs here"
      : "No differences detected here";
  return { phrase, limit: "" };
}

/** The values behind the two readings. */
export function describeRegion(
  region: RegionMeasurement,
  { policy }: RegionalInspection,
): readonly (readonly [label: string, value: string])[] {
  const { meanColorDistance, stdColorDistance, exceeds } = region;
  const against = (limit: number, above: boolean) =>
    `${above ? "above" : "not above"} the threshold of ${limit}`;
  return [
    [
      "Largest mean RGB channel delta",
      `${meanColorDistance} of 255, ${against(policy.meanColorMaxDelta, exceeds.meanColor)}`,
    ],
    [
      "Largest standard deviation RGB delta",
      `${stdColorDistance} of 255, ${against(policy.stdColorMaxDelta, exceeds.stdColor)}`,
    ],
    [
      "Structural reliability",
      region.structureReliable
        ? `Reliable: both luminance variances are above ${policy.flatVarianceThreshold}`
        : `Unreliable: a luminance variance is not above ${policy.flatVarianceThreshold}`,
    ],
  ];
}

const HEADLINES = {
  differences_detected: {
    tone: "different",
    headline: "Differences detected",
    explanation: "Recompression or color processing can also cause differences.",
  },
  inconclusive: {
    tone: "neutral",
    headline: "Inconclusive",
    explanation:
      "No region is above a threshold, but a structural change cannot be ruled out where the photo is too flat.",
  },
  no_differences_detected: {
    tone: "same",
    headline: "No differences detected",
    explanation: "This does not show that the files are identical: fine details can be missed.",
  },
} as const;

const plural = (count: number) => (count === 1 ? "region" : "regions");

/**
 * Equal fingerprints are stronger evidence than the thresholds, so they replace
 * the verdict. How much structure was assessable stays in the note.
 */
function summarizeMatch({ total, structureUnavailable }: ReturnType<typeof regionCounts>) {
  return {
    tone: "match",
    headline: "Fingerprint matches",
    detail: `${total} of ${total} region descriptors match the reference`,
    coverage: "",
    explanation:
      "This does not prove identical files or pixels, or anything about authenticity. Where a photo has little texture, what its structure descriptors can show stays limited.",
    note:
      structureUnavailable === 0
        ? ""
        : `Structure was assessable in ${total - structureUnavailable} of ${total} regions; ${structureUnavailable} ${structureUnavailable === 1 ? "has" : "have"} too little texture.`,
  };
}

/**
 * The regions the active view outlines. The verdict covers every signal, so a
 * view that shows fewer also says how many are flagged in all.
 */
function describeViewCount(inspection: RegionalInspection, mode: ViewMode): string {
  const counts = modeCounts(inspection);
  const total = inspection.regions.length;
  const count = counts[mode];
  const signal = { structure: "structure", color: "color", combined: "structure or color" }[mode];
  if (mode === "combined") {
    const signals = [
      counts.color > 0 ? `color in ${counts.color}` : "",
      counts.structure === null ? "structure not assessable" : counts.structure > 0 ? `structure in ${counts.structure}` : "",
    ].filter(Boolean);
    const differ = `${count} of ${total} ${plural(total)} ${total === 1 ? "differs" : "differ"} from the reference`;
    return count === 0 || signals.length === 0 ? differ : `${differ} (${signals.join(", ")})`;
  }
  const shown =
    count === null
      ? "Structure could not be assessed in any region"
      : `${count} of ${total} ${plural(total)} ${total === 1 ? "differs" : "differ"} from the reference in ${signal}`;
  return counts.combined > (count ?? 0)
    ? `${shown}. ${counts.combined} flagged in all: see Combined`
    : shown;
}

/**
 * One verdict, which does not depend on the view, and the count for one view.
 * The count is not a share of pixels or a confidence.
 */
export function summarizeResult(inspection: RegionalInspection, mode: ViewMode = "combined") {
  const counts = regionCounts(inspection);
  if (inspection.fingerprintsEqual) return summarizeMatch(counts);
  const { total, structureUnavailable: flat } = counts;
  const assessable = total - flat;
  const both = inspection.regions.filter(
    (region) => region.exceeds.structure && colorDiffers(region),
  ).length;
  const notes = [
    assessable === 0
      ? `Structure could not be assessed in any of ${total} ${plural(total)}.`
      : `Structure differs in ${counts.structure} of ${assessable} assessable ${plural(assessable)}.`,
    `Color differs in ${counts.color} of ${total} ${plural(total)}.`,
  ];
  if (both > 0) notes.push(`${both} ${plural(both)} in both ${both === 1 ? "is" : "are"} flagged once.`);
  return {
    ...HEADLINES[inspection.status],
    detail: describeViewCount(inspection, mode),
    /** Always visible when evidence is missing, so it is not read as no change. */
    coverage:
      flat === 0
        ? ""
        : flat === total
          ? "Structure not assessable in any region"
          : `Structure not assessable in ${flat} of ${total} regions`,
    note: notes.join(" "),
  };
}

/** The global fingerprint, overall counts and applied policy, for the technical details. */
export function describeGlobal(inspection: RegionalInspection) {
  // exceedsGlobalThreshold refers to the policy, not to what search accepts.
  const { globalDistance, policy } = inspection;
  const agreement = Number((((64 - globalDistance) / 64) * 100).toFixed(1));
  const counts = regionCounts(inspection);
  const rows: readonly (readonly [label: string, value: string])[] = [
    ["Global fingerprint agreement", `${agreement}% (matching bits, not percentage of image unchanged)`],
    ["Global distance", `${globalDistance} of 64 bits`],
    ["Standard search cutoff", `${SEARCH_MAX_HAMMING} bits`],
    ["Inconclusive regions", `${counts.inconclusive} of ${counts.total}`],
    ["Applied comparison policy", `${policy.id} version ${policy.version} (${policy.decisionRule})`],
    [
      "Applied region thresholds",
      `Structure above ${policy.structureMaxHamming} bits, mean color above ${policy.meanColorMaxDelta}, ` +
        `color standard deviation above ${policy.stdColorMaxDelta}; structure unassessed at variance ${policy.flatVarianceThreshold} or less`,
    ],
  ];
  return {
    rows,
    note: globalDistance > SEARCH_MAX_HAMMING
      ? "The global distance is above the standard search cutoff. This reference was selected explicitly, so every region is still compared. A high value can come from large edits, different framing or a different photo."
      : "The global distance is within the standard search cutoff. It is context only.",
  };
}

export interface Reading {
  readonly label: "Structure" | "Color";
  /** Null when there is no usable measurement. */
  readonly value: number | null;
  readonly max: number;
  /** Null when no single threshold applies. */
  readonly threshold: number | null;
  readonly text: string;
  readonly context: string;
}

/** The two measurements of one region, each against its applied threshold. */
export function regionReadings(
  region: RegionMeasurement,
  { policy, fingerprintsEqual }: RegionalInspection,
): readonly Reading[] {
  const { structureReliable, structureDistance, meanColorDistance, stdColorDistance } = region;
  const { structureMaxHamming, meanColorMaxDelta, stdColorMaxDelta } = policy;
  const delta = Math.max(meanColorDistance, stdColorDistance);
  const oneColorLimit = meanColorMaxDelta === stdColorMaxDelta ? meanColorMaxDelta : null;
  const limits =
    oneColorLimit === null
      ? `thresholds (mean ${meanColorMaxDelta}, standard deviation ${stdColorMaxDelta})`
      : `threshold of ${oneColorLimit}`;
  return [
    {
      label: "Structure",
      value: structureReliable ? structureDistance : null,
      max: FULL_SCALE.structure,
      threshold: structureMaxHamming,
      text: structureReliable ? `${structureDistance} of 64 bits differ` : "Unavailable: too little texture",
      context: structureReliable
        ? `${region.exceeds.structure ? "Above" : "Not above"} the threshold of ${structureMaxHamming}`
        : fingerprintsEqual
          ? "The stored descriptors match. This is not a structural assessment."
          : "Not assessed. This does not mean unchanged.",
    },
    {
      label: "Color",
      value: delta,
      max: FULL_SCALE.color,
      threshold: oneColorLimit,
      text: `Largest RGB difference ${delta} of 255`,
      context: `${colorDiffers(region) ? "Above" : "Not above"} the ${limits}`,
    },
  ];
}

/** Rows and columns counted from 1, as read on screen. */
export function regionName({ index, box: { width } }: RegionMeasurement): string {
  const size = Math.round(1 / width);
  return `Region row ${Math.floor(index / size) + 1}, column ${(index % size) + 1}`;
}
