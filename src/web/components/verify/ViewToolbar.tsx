import { useRef } from "react";
import type { Ref } from "react";
import type { RegionalInspection } from "#engine";
import { useHold } from "../../hooks/useHold.ts";
import type { RegionView } from "../../hooks/useRegionView.ts";
import { modeCounts, OPACITY, VIEW_MODES } from "../../views/region-overlay.ts";
import type { ViewMode } from "../../views/region-overlay.ts";
import type { RegionViewState } from "../../views/region-state.ts";
import { Segmented } from "../ui/Segmented.tsx";

const MODE_LABELS: Record<ViewMode, string> = { structure: "Structure", color: "Color", combined: "Combined" };

interface ViewToolbarProps {
  readonly inspection: RegionalInspection;
  readonly state: RegionViewState;
  readonly view: RegionView;
  readonly optionsOpen: boolean;
  readonly onOptionsToggle: (open: boolean) => void;
  readonly optionsSummaryRef: Ref<HTMLElement>;
}

export function ViewToolbar({ inspection, state, view, optionsOpen, onOptionsToggle, optionsSummaryRef }: ViewToolbarProps) {
  const hold = useRef<HTMLButtonElement>(null);
  useHold(hold, view.hold, view.release);
  const counts = modeCounts(inspection);
  return (
    <div id="toolbar">
      <Segmented
        label="Overlay view"
        value={state.mode}
        onChange={view.setMode}
        options={VIEW_MODES.map((mode) => {
          const count = counts[mode];
          return {
            value: mode,
            id: `view-${mode}`,
            title: count === null ? "No region could be assessed" : `Regions flagged in this view: ${count}`,
            label: (
              <>
                {MODE_LABELS[mode]} <span className="count">· {count ?? "n/a"}</span>
              </>
            ),
          };
        })}
      />
      <div className="tools">
        <button ref={hold} id="overlay-hold" type="button" aria-label="Hold to hide overlay" data-held={state.held}>
          Hold to hide
        </button>
        <details id="view-options" open={optionsOpen} onToggle={(event) => onOptionsToggle(event.currentTarget.open)}>
          <summary ref={optionsSummaryRef}>View options</summary>
          <div className="menu">
            <label className="slider">
              Shading
              <input
                id="overlay-opacity"
                type="range"
                min={OPACITY.min}
                max={OPACITY.max}
                step={5}
                value={state.opacity}
                aria-label="Shading opacity"
                onChange={(event) => view.setOpacity(event.currentTarget.valueAsNumber)}
              />
              <output id="overlay-opacity-value" htmlFor="overlay-opacity">
                {state.opacity}%
              </output>
            </label>
            <label>
              <input
                id="overlay-shown"
                type="checkbox"
                checked={state.shown}
                onChange={(event) => view.setShown(event.currentTarget.checked)}
              />{" "}
              Show overlay
            </label>
          </div>
        </details>
      </div>
    </div>
  );
}
