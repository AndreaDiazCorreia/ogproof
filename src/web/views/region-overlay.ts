import type { RegionalInspection, RegionMeasurement } from "#engine";

/** In toolbar order; the first is the default. */
export const VIEW_MODES = ["structure", "color", "combined"] as const;
export type ViewMode = (typeof VIEW_MODES)[number];

/** Shading opacity in percent. Outlines do not fade with it. */
export const OPACITY = { min: 0, max: 100, initial: 35 } as const;

/** Fixed full-scale values, the same for every photo: hash bits and RGB byte units. */
export const FULL_SCALE = { structure: 64, color: 255 } as const;

export interface RegionOverlay {
  /** 0 to 1 on the fixed scale, or null when the view has no usable signal. */
  readonly strength: number | null;
  /** Missing structure is marked: only on request, and never for equal fingerprints. */
  readonly hatched: boolean;
  /** A measurement this view includes is above its threshold. Only then is it marked. */
  readonly differs: boolean;
}

export interface OverlayOptions {
  readonly fingerprintsEqual?: boolean;
  /** The user asked to see where structure cannot be assessed. */
  readonly hatch?: boolean;
}

/** Fractions of each full scale. Structure is null when it is unreliable. */
export function signals(region: RegionMeasurement): { structure: number | null; color: number } {
  return {
    structure: region.structureReliable ? region.structureDistance / FULL_SCALE.structure : null,
    color: Math.max(region.meanColorDistance, region.stdColorDistance) / FULL_SCALE.color,
  };
}

export const colorDiffers = ({ exceeds }: RegionMeasurement) => exceeds.meanColor || exceeds.stdColor;

export function overlayFor(
  region: RegionMeasurement,
  mode: ViewMode,
  { fingerprintsEqual = false, hatch = false }: OverlayOptions = {},
): RegionOverlay {
  const { structure, color } = signals(region);
  const fraction =
    mode === "structure" ? structure : mode === "color" ? color : Math.max(color, structure ?? 0);
  return {
    // The square root keeps small differences visible without reordering any.
    strength: fraction === null ? null : Math.sqrt(fraction),
    hatched: hatch && !fingerprintsEqual && mode !== "color" && structure === null,
    differs:
      (mode !== "color" && region.exceeds.structure) || (mode !== "structure" && colorDiffers(region)),
  };
}

/** Whether asking for unassessable structure would show anything. */
export function hatchApplies(inspection: RegionalInspection, mode: ViewMode): boolean {
  return (
    !inspection.fingerprintsEqual &&
    mode !== "color" &&
    inspection.regions.some((region) => !region.structureReliable)
  );
}

/** One hue, denser for larger values; clear at zero. */
export function shadeColor(strength: number): string {
  return `rgb(255 112 48 / ${(0.75 * strength).toFixed(3)})`;
}

export function regionCounts({ regions }: RegionalInspection) {
  const count = (matches: (region: RegionMeasurement) => boolean) => regions.filter(matches).length;
  return {
    total: regions.length,
    different: count((region) => region.status === "difference_detected"),
    inconclusive: count((region) => region.status === "inconclusive"),
    color: count(colorDiffers),
    structure: count((region) => region.exceeds.structure),
    structureUnavailable: count((region) => !region.structureReliable),
  };
}

/** Regions marked by each view. Combined is their union, not their sum. */
export function modeCounts(inspection: RegionalInspection) {
  const { total, structure, color, structureUnavailable } = regionCounts(inspection);
  return {
    /** Null when no region could be assessed, which is not the same as zero. */
    structure: structureUnavailable === total ? null : structure,
    color,
    combined: inspection.regions.filter((region) => overlayFor(region, "combined").differs).length,
  };
}
