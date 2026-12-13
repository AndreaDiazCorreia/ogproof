// What the Verify screen shows for measured regions, without the DOM. The
// measurements and threshold crossings come from the engine.
import type { RegionalInspection, RegionMeasurement } from "#engine";

/** In toolbar order; the first is the default. */
export const VIEW_MODES = ["structure", "color", "combined"] as const;
export type ViewMode = (typeof VIEW_MODES)[number];

/** Overlay shading opacity in percent. It never reaches zero: hiding is a separate control. */
export const OPACITY = { min: 20, max: 100, initial: 80 } as const;

/** Fixed full-scale values, the same for every photo: hash bits and RGB byte units. */
export const FULL_SCALE = { structure: 64, color: 255 } as const;

export interface RegionOverlay {
  /** 0 to 1 on the fixed scale, or null when the view has no usable signal. */
  readonly strength: number | null;
  /** The view includes structure, but this region has too little texture for it. */
  readonly structureMissing: boolean;
  /** A measurement this view includes is above its threshold. Only then is it marked. */
  readonly differs: boolean;
}

/** Fractions of each full scale. Structure is null when it is unreliable. */
export function signals(region: RegionMeasurement): { structure: number | null; color: number } {
  return {
    structure: region.structureReliable ? region.structureDistance / FULL_SCALE.structure : null,
    color: Math.max(region.meanColorDistance, region.stdColorDistance) / FULL_SCALE.color,
  };
}

const colorDiffers = ({ exceeds }: RegionMeasurement) => exceeds.meanColor || exceeds.stdColor;

export function overlayFor(
  region: RegionMeasurement,
  mode: ViewMode,
  /** The whole fingerprint equals the reference's, so missing structure is not marked. */
  fingerprintsEqual = false,
): RegionOverlay {
  const { structure, color } = signals(region);
  const fraction =
    mode === "structure" ? structure : mode === "color" ? color : Math.max(color, structure ?? 0);
  return {
    // The square root keeps small differences visible without reordering any.
    strength: fraction === null ? null : Math.sqrt(fraction),
    structureMissing: !fingerprintsEqual && mode !== "color" && structure === null,
    differs:
      (mode !== "color" && region.exceeds.structure) || (mode !== "structure" && colorDiffers(region)),
  };
}

/** Yellow and faint for small values, red and dense for large ones; clear at zero. */
export function heatColor(strength: number): string {
  return `hsl(${Math.round(60 * (1 - strength))} 100% 45% / ${(0.75 * strength).toFixed(3)})`;
}

/** Which kind of measurement is above its threshold, never how large it looks. */
export function summarizeRegion(
  { exceeds, structureReliable }: RegionMeasurement,
  fingerprintsEqual = false,
): string {
  if (fingerprintsEqual) {
    return structureReliable
      ? "Descriptors match"
      : "Descriptors match; structure limited (too little texture)";
  }
  const color = exceeds.meanColor || exceeds.stdColor;
  if (!structureReliable) {
    return color
      ? "Color above threshold; structure unavailable"
      : "Color below thresholds; structure unavailable";
  }
  if (color) return exceeds.structure ? "Both color and structure above thresholds" : "Mostly color";
  return exceeds.structure ? "Mostly structure" : "Below thresholds";
}

export function describeRegion(
  region: RegionMeasurement,
  { policy }: RegionalInspection,
): readonly (readonly [label: string, value: string])[] {
  const { structureDistance, meanColorDistance, stdColorDistance, exceeds } = region;
  const against = (limit: number, above: boolean) =>
    `${above ? "above" : "not above"} the threshold of ${limit}`;
  const { structure, color } = signals(region);
  return [
    [
      "Structure distance",
      region.structureReliable
        ? `${structureDistance} of 64 bits, ${against(policy.structureMaxHamming, exceeds.structure)}`
        : `Unavailable: too little texture. The raw hash distance, ${structureDistance} of 64 bits, is not used.`,
    ],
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
    [
      "Size on the fixed display scales (not a threshold test)",
      `Color ${percent(color)}, structure ${structure === null ? "unavailable" : percent(structure)}`,
    ],
  ];
}

const percent = (fraction: number) => `${(100 * fraction).toFixed(1)}%`;

export function regionCounts({ regions }: RegionalInspection) {
  const count = (matches: (region: RegionMeasurement) => boolean) => regions.filter(matches).length;
  return {
    total: regions.length,
    different: count((region) => region.status === "difference_detected"),
    inconclusive: count((region) => region.status === "inconclusive"),
    color: count((region) => region.exceeds.meanColor || region.exceeds.stdColor),
    structure: count((region) => region.exceeds.structure),
    structureUnavailable: count((region) => !region.structureReliable),
  };
}

const HEADLINES = {
  differences_detected: {
    tone: "different",
    label: "Above thresholds",
    headline: "Differences detected",
    explanation: "Recompression or color processing can also cause differences.",
  },
  inconclusive: {
    tone: "neutral",
    label: "Incomplete comparison",
    headline: "Inconclusive",
    explanation:
      "No region is above a threshold, but a structural change cannot be ruled out where the photo is too flat.",
  },
  no_differences_detected: {
    tone: "same",
    label: "Within thresholds",
    headline: "No differences detected",
    explanation: "This does not show that the files are identical: fine details can be missed.",
  },
} as const;

const plural = (count: number) => (count === 1 ? "region" : "regions");

/**
 * Equal fingerprints are stronger evidence than the thresholds, so they replace
 * the headline and counts. How much structure was assessable stays in the note.
 */
function summarizeMatch({ total, structureUnavailable }: ReturnType<typeof regionCounts>) {
  return {
    tone: "match",
    label: "Exact descriptor match",
    headline: "Fingerprint matches",
    context: "All stored descriptors match the reference",
    explanation:
      "This does not prove identical files or pixels, or anything about authenticity. Where a photo has little texture, what its structure descriptors can show stays limited.",
    structure: `${total} of ${total} region descriptors match`,
    color: "",
    brief: "",
    note:
      structureUnavailable === 0
        ? ""
        : `Structure was assessable in ${total - structureUnavailable} of ${total} regions; ${structureUnavailable} ${structureUnavailable === 1 ? "has" : "have"} too little texture.`,
  };
}

/**
 * The headline and the two region counts. Structure is counted over the regions
 * where it can be assessed, color over all of them. Neither is a share of pixels
 * or a confidence.
 */
export function summarizeResult(inspection: RegionalInspection) {
  const counts = regionCounts(inspection);
  if (inspection.fingerprintsEqual) return summarizeMatch(counts);
  const assessable = counts.total - counts.structureUnavailable;
  const both = inspection.regions.filter(
    (region) => region.exceeds.structure && colorDiffers(region),
  ).length;
  const brief: string[] = [];
  if (counts.structureUnavailable > 0) brief.push(`Structure unavailable: ${counts.structureUnavailable}`);
  if (both > 0) brief.push(`In both counts: ${both}`);
  const notes: string[] = [];
  if (counts.structureUnavailable > 0) {
    notes.push(
      `Structure unavailable in ${counts.structureUnavailable} ${plural(counts.structureUnavailable)} (too little texture).`,
    );
  }
  if (both > 0) {
    notes.push(`${both} ${plural(both)} ${both === 1 ? "differs" : "differ"} in both, so the counts overlap.`);
  }
  return {
    ...HEADLINES[inspection.status],
    /** Always shown beside the headline: a result only means something against it. */
    context: "relative to the reference",
    /** The short form of the note, kept next to the counts. */
    brief: brief.join(" · "),
    structure:
      assessable === 0
        ? `Structure could not be assessed (0 of ${counts.total} regions assessable)`
        : `Structure differs in ${counts.structure} of ${assessable} assessable ${plural(assessable)}`,
    color: `Color differs in ${counts.color} of ${counts.total} ${plural(counts.total)}`,
    note: notes.join(" "),
  };
}

/** The global fingerprint and overall counts, for the technical details. */
export function describeGlobal(inspection: RegionalInspection) {
  const { globalDistance, exceedsGlobalThreshold, policy } = inspection;
  const agreement = Number((((64 - globalDistance) / 64) * 100).toFixed(1));
  const counts = regionCounts(inspection);
  const rows: readonly (readonly [label: string, value: string])[] = [
    ["Global fingerprint agreement", `${agreement}% (matching bits, not percentage of image unchanged)`],
    ["Global distance", `${globalDistance} of 64 bits`],
    ["Search cutoff", `${policy.globalMaxHamming} bits`],
    ["Regions above at least one threshold", `${counts.different} of ${counts.total}`],
    ["Inconclusive regions", `${counts.inconclusive} of ${counts.total}`],
  ];
  return {
    rows,
    note: exceedsGlobalThreshold
      ? "The global distance is above the search cutoff. The cutoff only picks search candidates; you chose this reference, so every region is still compared. A high value can come from large edits, different framing or a different photo."
      : "The global distance is within the search cutoff. It is context only.",
  };
}

/** Says what the chosen view leaves unmarked, so an empty overlay is not read as no difference. */
export function viewNote({ regions }: RegionalInspection, mode: ViewMode): string {
  if (mode === "combined") return "";
  const count = regions.filter(
    (region) => !overlayFor(region, mode).differs && overlayFor(region, "combined").differs,
  ).length;
  if (count === 0) return "";
  const other = mode === "structure" ? "color" : "structure";
  return `${count} ${plural(count)} with ${other} differences only ${count === 1 ? "is" : "are"} not marked in this view.`;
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

/** The two measurements of one region, each against its signed threshold. */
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

/** Arrow, Home and End movement over a square row-major grid. Null for other keys. */
export function moveInGrid(index: number, key: string, size: number): number | null {
  const column = index % size;
  const row = Math.floor(index / size);
  switch (key) {
    case "ArrowLeft":
      return column > 0 ? index - 1 : index;
    case "ArrowRight":
      return column < size - 1 ? index + 1 : index;
    case "ArrowUp":
      return row > 0 ? index - size : index;
    case "ArrowDown":
      return row < size - 1 ? index + size : index;
    case "Home":
      return index - column;
    case "End":
      return index - column + size - 1;
    default:
      return null;
  }
}

export interface RegionViewState {
  /** Null when there is nothing to show; no overlay or selection may remain. */
  readonly inspection: RegionalInspection | null;
  readonly mode: ViewMode;
  readonly selected: number | null;
  /** Shading opacity in percent. */
  readonly opacity: number;
  /** The overlay toggle. */
  readonly shown: boolean;
  /** True only while the hold-to-hide control is pressed. */
  readonly held: boolean;
}

/**
 * The view mode and opacity are preferences and survive a new copy. The selection
 * and any hiding do not, so a new result never appears unmarked.
 */
export function createRegionView(show: (state: RegionViewState) => void) {
  let state: RegionViewState = {
    inspection: null,
    mode: VIEW_MODES[0],
    selected: null,
    opacity: OPACITY.initial,
    shown: true,
    held: false,
  };
  const update = (change: Partial<RegionViewState>) => {
    state = { ...state, ...change };
    show(state);
  };
  const reset = (inspection: RegionalInspection | null) =>
    update({ inspection, selected: null, shown: true, held: false });
  return {
    load: (inspection: RegionalInspection) => reset(inspection),
    clear: () => reset(null),
    setMode: (mode: ViewMode) => update({ mode }),
    select(index: number) {
      if (state.inspection?.regions[index]) update({ selected: index });
    },
    setOpacity(percent: number) {
      if (!Number.isFinite(percent)) return;
      update({ opacity: Math.min(OPACITY.max, Math.max(OPACITY.min, percent)) });
    },
    setShown: (shown: boolean) => update({ shown }),
    hold() {
      if (state.inspection && !state.held) update({ held: true });
    },
    release() {
      if (state.held) update({ held: false });
    },
  };
}
