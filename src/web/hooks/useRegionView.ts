import { useState } from "react";
import { createRegionView, INITIAL_REGION_VIEW } from "../views/region-state.ts";
import type { RegionViewState } from "../views/region-state.ts";

export type RegionView = ReturnType<typeof createRegionView>;

export function useRegionView(): readonly [RegionViewState, RegionView] {
  const [state, setState] = useState(INITIAL_REGION_VIEW);
  const [view] = useState(() => createRegionView(setState));
  return [state, view];
}
