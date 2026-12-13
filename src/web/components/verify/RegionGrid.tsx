import { useImperativeHandle, useRef, useState } from "react";
import type { Ref } from "react";
import { regionName, regionVerdict } from "../../views/region-view.ts";
import { overlayFor, shadeColor } from "../../views/region-overlay.ts";
import { moveInGrid } from "../../views/region-state.ts";
import type { RegionViewState } from "../../views/region-state.ts";
import { cssVars } from "../ui/css-vars.ts";

export interface RegionGridHandle {
  /** Moves keyboard focus, and the grid's one tab stop, to a region. */
  focus(index: number): void;
}

interface RegionGridProps {
  readonly ref?: Ref<RegionGridHandle>;
  readonly state: RegionViewState;
  readonly onSelect: (index: number) => void;
}

/**
 * One button per region, positioned in percent of the photo. Selection is white
 * and outside the region; differences are orange and inside it. One tab stop for
 * the whole grid; the arrow keys move within it.
 */
export function RegionGrid({ ref, state, onSelect }: RegionGridProps) {
  const { inspection, mode, selected, opacity, hatch, shown, held } = state;
  const cells = useRef<(HTMLButtonElement | null)[]>([]);
  const [tabStop, setTabStop] = useState(0);
  const focusCell = (index: number) => {
    setTabStop(index);
    cells.current[index]?.focus();
  };
  useImperativeHandle(ref, () => ({ focus: focusCell }));

  return (
    <div
      id="regions"
      role="group"
      aria-label="Photo regions. Arrow keys move, Enter inspects."
      className={!shown || held ? "off" : undefined}
      style={cssVars({ "--overlay-opacity": String(opacity / 100) })}
    >
      {inspection?.regions.map((region, index) => {
        const { fingerprintsEqual } = inspection;
        const { strength, hatched, differs } = overlayFor(region, mode, { fingerprintsEqual, hatch });
        const { phrase, limit } = regionVerdict(region, fingerprintsEqual);
        const { x, y, width, height } = region.box;
        return (
          <button
            key={region.index}
            ref={(cell) => {
              cells.current[index] = cell;
            }}
            type="button"
            className={["region", differs && "differs", hatched && "no-structure"].filter(Boolean).join(" ")}
            tabIndex={index === tabStop ? 0 : -1}
            aria-pressed={index === selected}
            aria-label={[`${regionName(region)}: ${phrase}`, limit].filter(Boolean).join(". ")}
            style={{
              left: `${x * 100}%`,
              top: `${y * 100}%`,
              width: `${width * 100}%`,
              height: `${height * 100}%`,
              ...cssVars({ "--shade": differs && strength !== null ? shadeColor(strength) : "transparent" }),
            }}
            onClick={() => {
              setTabStop(index);
              onSelect(index);
            }}
            onKeyDown={(event) => {
              const next = moveInGrid(index, event.key, Math.round(1 / width));
              if (next === null) return;
              event.preventDefault();
              focusCell(next);
            }}
          />
        );
      })}
    </div>
  );
}
