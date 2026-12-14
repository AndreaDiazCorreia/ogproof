import type { RegionalInspection } from "#engine";
import { summarizeResult } from "../../views/region-view.ts";
import type { ViewMode } from "../../views/region-overlay.ts";

interface VerdictProps {
  readonly inspection: RegionalInspection;
  /** The count follows the view, so it matches the outlines shown. */
  readonly mode: ViewMode;
}

/** Takes the status line's place above the photo. The rule style repeats the tone in words. */
export function Verdict({ inspection, mode }: VerdictProps) {
  const summary = summarizeResult(inspection, mode);
  return (
    <div id="verdict" className="finding" data-tone={summary.tone}>
      <h2 id="headline">{summary.headline}</h2>
      <p id="verdict-detail">{summary.detail}</p>
      <p id="coverage">{summary.coverage}</p>
    </div>
  );
}
