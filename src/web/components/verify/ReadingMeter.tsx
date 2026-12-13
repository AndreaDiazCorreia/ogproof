import type { Reading } from "../../views/region-view.ts";

/** The bar repeats the text on a linear scale, with a tick at the threshold. */
export function ReadingMeter({ label, value, max, threshold, text, context }: Reading) {
  return (
    <div className="reading">
      <h4>{label}</h4>
      <p>{text}</p>
      {value !== null && (
        <div
          className="bar"
          role="meter"
          aria-label={`${label} measurement`}
          aria-valuemin={0}
          aria-valuemax={max}
          aria-valuenow={value}
          aria-valuetext={`${text}. ${context}`}
        >
          <span style={{ width: `${(100 * value) / max}%` }} />
          {threshold !== null && <i style={{ left: `${(100 * threshold) / max}%` }} />}
        </div>
      )}
      <p className="hint">{context}</p>
    </div>
  );
}
