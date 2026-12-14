import type { RegionalInspection } from "#engine";
import { OPACITY } from "./region-overlay.ts";
import type { ViewMode } from "./region-overlay.ts";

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
  /** The inspected region. The inspector is open exactly when this is set. */
  readonly selected: number | null;
  /** Shading opacity in percent. */
  readonly opacity: number;
  /** Show where structure cannot be assessed. */
  readonly hatch: boolean;
  /** The overlay toggle. */
  readonly shown: boolean;
  /** True only while the hold-to-hide control is pressed. */
  readonly held: boolean;
}

export const INITIAL_REGION_VIEW: RegionViewState = {
  inspection: null,
  // Combined outlines every flagged region, so the first view agrees with the verdict.
  mode: "combined",
  selected: null,
  opacity: OPACITY.initial,
  hatch: false,
  shown: true,
  held: false,
};

/**
 * The view mode, opacity and hatching are preferences and survive a new copy. The
 * selection and any hiding do not, so a new result never appears unmarked.
 */
export function createRegionView(show: (state: RegionViewState) => void) {
  let state = INITIAL_REGION_VIEW;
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
    close() {
      if (state.selected !== null) update({ selected: null });
    },
    setOpacity(percent: number) {
      if (!Number.isFinite(percent)) return;
      update({ opacity: Math.min(OPACITY.max, Math.max(OPACITY.min, percent)) });
    },
    setHatch: (hatch: boolean) => update({ hatch }),
    setShown: (shown: boolean) => update({ shown }),
    hold() {
      if (state.inspection && !state.held) update({ held: true });
    },
    release() {
      if (state.held) update({ held: false });
    },
  };
}
