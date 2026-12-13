import { useState } from "react";
import { createRegionView, INITIAL_REGION_VIEW } from "../views/region-view.ts";
import type { RegionViewState } from "../views/region-view.ts";

export type RegionView = ReturnType<typeof createRegionView>;

/** The overlay state machine from region-view.ts, rendered by React. */
export function useRegionView(): readonly [RegionViewState, RegionView] {
  const [state, setState] = useState(INITIAL_REGION_VIEW);
  const [view] = useState(() => createRegionView(setState));
  return [state, view];
}
