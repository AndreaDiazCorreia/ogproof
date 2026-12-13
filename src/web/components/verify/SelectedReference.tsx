import type { RecordTimestampView } from "../../views/index-view.ts";

interface SelectedReferenceProps {
  readonly name: string;
  readonly timestamp: RecordTimestampView | null;
}

/** The reference in use. The badge's shape repeats the timestamp state, so color is never the only cue. */
export function SelectedReference({ name, timestamp }: SelectedReferenceProps) {
  return (
    <section id="selected-reference" className="panel" aria-label="Reference in use">
      <p id="compared-with">{name}</p>
      <p className="hint">Signature verified. Similarity is not proof of origin.</p>
      <div aria-live="polite">
        <p id="record-timestamp" className="badge" data-state={timestamp?.state ?? "unchecked"}>
          {timestamp?.label}
        </p>
      </div>
    </section>
  );
}
