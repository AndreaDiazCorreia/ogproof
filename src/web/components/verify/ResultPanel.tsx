import { useEffect, useRef, useState } from "react";
import type { RegionalInspection } from "#engine";
import type { RegionView } from "../../hooks/useRegionView.ts";
import { describeGlobal, summarizeResult } from "../../views/region-view.ts";
import { hatchApplies } from "../../views/region-overlay.ts";
import type { RegionViewState } from "../../views/region-state.ts";
import { Terms } from "../ui/Terms.tsx";
import { Inspector } from "./Inspector.tsx";
import { ViewToolbar } from "./ViewToolbar.tsx";

interface ResultPanelProps {
  /** Keyed by the parent, so folded sections reset for each new result. */
  readonly inspection: RegionalInspection;
  readonly state: RegionViewState;
  readonly view: RegionView;
  /** Escape is handled only while the Check screen is shown. */
  readonly active: boolean;
  /** Closes the inspector and returns focus to the inspected region. */
  readonly onCloseInspector: () => void;
}

export function ResultPanel({ inspection, state, view, active, onCloseInspector }: ResultPanelProps) {
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const optionsSummary = useRef<HTMLElement>(null);
  const summary = summarizeResult(inspection);
  const global = describeGlobal(inspection);
  // Equal fingerprints leave nothing to mark: the photo is shown as it is.
  const marked = !inspection.fingerprintsEqual;

  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (!optionsOpen) return onCloseInspector();
      setOptionsOpen(false);
      optionsSummary.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active, optionsOpen, onCloseInspector]);

  return (
    <div id="result">
      {hatchApplies(inspection, state.mode) && (
        <label id="hatch-option">
          <input
            id="show-unassessable"
            type="checkbox"
            checked={state.hatch}
            onChange={(event) => view.setHatch(event.currentTarget.checked)}
          />{" "}
          Show unassessable structure
        </label>
      )}

      {marked && (
        <ViewToolbar
          inspection={inspection}
          state={state}
          view={view}
          optionsOpen={optionsOpen}
          onOptionsToggle={setOptionsOpen}
          optionsSummaryRef={optionsSummary}
        />
      )}

      {state.selected === null && (
        <p id="stage-hint" className="hint">
          Select a region on the photo to inspect it.
        </p>
      )}
      <div aria-live="polite">
        {state.selected !== null && (
          <Inspector
            inspection={inspection}
            selected={state.selected}
            detailsOpen={detailsOpen}
            onDetailsToggle={setDetailsOpen}
            onClose={onCloseInspector}
          />
        )}
      </div>

      <details id="technical">
        <summary>Result details</summary>
        <p id="explanation" className="hint">
          {summary.explanation}
        </p>
        {summary.note && (
          <p id="count-note" className="hint">
            {summary.note}
          </p>
        )}
        {marked && (
          <p id="marks-note" className="hint">
            An outline marks a region above a threshold in the selected view, with stronger shading for larger
            measurements on a scale fixed for every photo. Unmarked does not mean unchanged. Regions are grid
            squares, not object outlines.
          </p>
        )}
        <p className="hint">A valid signature does not identify a person.</p>
        <Terms id="global-values" rows={global.rows} />
        <p id="global-note" className="hint">
          {global.note}
        </p>
      </details>
    </div>
  );
}
