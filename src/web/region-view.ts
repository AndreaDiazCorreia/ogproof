// What the Verify screen shows for measured regions, without the DOM. The
// measurements and threshold crossings come from the engine.
import type { RegionalInspection, RegionMeasurement } from "#engine";

export const VIEW_MODES = ["combined", "structure", "color"] as const;
export type ViewMode = (typeof VIEW_MODES)[number];

/** Fixed full-scale values, the same for every photo: hash bits and RGB byte units. */
export const FULL_SCALE = { structure: 64, color: 255 } as const;

export interface RegionOverlay {
  /** 0 to 1 on the fixed scale, or null when the view has no usable signal. */
  readonly strength: number | null;
  /** The view includes structure, but this region has too little texture for it. */
  readonly structureMissing: boolean;
}

/** Fractions of each full scale. Structure is null when it is unreliable. */
export function signals(region: RegionMeasurement): { structure: number | null; color: number } {
  return {
    structure: region.structureReliable ? region.structureDistance / FULL_SCALE.structure : null,
    color: Math.max(region.meanColorDistance, region.stdColorDistance) / FULL_SCALE.color,
  };
}

export function overlayFor(region: RegionMeasurement, mode: ViewMode): RegionOverlay {
  const { structure, color } = signals(region);
  const fraction =
    mode === "structure" ? structure : mode === "color" ? color : Math.max(color, structure ?? 0);
  return {
    // The square root keeps small differences visible without reordering any.
    strength: fraction === null ? null : Math.sqrt(fraction),
    structureMissing: mode !== "color" && structure === null,
  };
}

/** Yellow and faint for small values, red and dense for large ones; clear at zero. */
export function heatColor(strength: number): string {
  return `hsl(${Math.round(60 * (1 - strength))} 100% 45% / ${(0.75 * strength).toFixed(3)})`;
}

/** Which kind of measurement is above its threshold, never how large it looks. */
export function summarizeRegion({ exceeds, structureReliable }: RegionMeasurement): string {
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
}

/** The view mode is a preference and survives a new copy; the selection does not. */
export function createRegionView(show: (state: RegionViewState) => void) {
  let state: RegionViewState = { inspection: null, mode: "combined", selected: null };
  const update = (change: Partial<RegionViewState>) => {
    state = { ...state, ...change };
    show(state);
  };
  return {
    load: (inspection: RegionalInspection) => update({ inspection, selected: null }),
    clear: () => update({ inspection: null, selected: null }),
    setMode: (mode: ViewMode) => update({ mode }),
    select(index: number) {
      if (state.inspection?.regions[index]) update({ selected: index });
    },
  };
}
