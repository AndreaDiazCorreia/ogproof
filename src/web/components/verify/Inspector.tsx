import type { RegionalInspection } from "#engine";
import { describeRegion, regionName, regionReadings, regionVerdict } from "../../views/region-view.ts";
import { Terms } from "../ui/Terms.tsx";
import { ReadingMeter } from "./ReadingMeter.tsx";

interface InspectorProps {
  readonly inspection: RegionalInspection;
  readonly selected: number;
  readonly detailsOpen: boolean;
  readonly onDetailsToggle: (open: boolean) => void;
  readonly onClose: () => void;
}

/** Open in the rail only while a region is selected; the photo keeps its size. */
export function Inspector({ inspection, selected, detailsOpen, onDetailsToggle, onClose }: InspectorProps) {
  const region = inspection.regions[selected];
  if (!region) return null;
  const { phrase, limit } = regionVerdict(region, inspection.fingerprintsEqual);
  return (
    <aside id="inspector" aria-labelledby="region-phrase">
      <div className="inspector-head">
        <p id="region-title">{regionName(region)}</p>
        <button id="inspector-close" type="button" onClick={onClose}>
          Close
        </button>
      </div>
      <h3 id="region-phrase">{phrase}</h3>
      <p id="region-limit">{limit}</p>
      <details id="region-details" open={detailsOpen} onToggle={(event) => onDetailsToggle(event.currentTarget.open)}>
        <summary>Measurements</summary>
        <div id="region-readings">
          {regionReadings(region, inspection).map((reading) => (
            <ReadingMeter key={reading.label} {...reading} />
          ))}
        </div>
        <Terms id="region-values" rows={describeRegion(region, inspection)} />
      </details>
    </aside>
  );
}
