import type { ReactNode, Ref } from "react";
import { OFFLINE_NOTE } from "../../views/index-view.ts";
import type { VerifySource } from "../../flows/verify-flow.ts";
import { Segmented } from "../ui/Segmented.tsx";

interface ReferenceBoxProps {
  readonly ref: Ref<HTMLDetailsElement>;
  readonly summaryRef: Ref<HTMLElement>;
  /** Folded once the photo is compared; the summary then names what opening it offers. */
  readonly folded: boolean;
  readonly summary: string;
  readonly open: boolean;
  readonly onToggle: (open: boolean) => void;
  readonly source: VerifySource;
  /** False in a build without a server. */
  readonly canSearch: boolean;
  readonly onSource: (source: VerifySource) => void;
  readonly children: ReactNode;
}

/** Open while choosing a reference, folded once the photo is compared. */
export function ReferenceBox(props: ReferenceBoxProps) {
  const { ref, summaryRef, folded, summary, open, onToggle, source, canSearch, onSource, children } = props;
  return (
    <details ref={ref} id="reference-box" className="panel" open={open} onToggle={(event) => onToggle(event.currentTarget.open)}>
      {/* Hidden rather than removed: without a summary the browser adds its own. */}
      <summary ref={summaryRef} id="reference-summary" hidden={!folded}>
        {summary}
      </summary>
      <h2>Reference</h2>
      <Segmented
        label="Reference source"
        value={source}
        onChange={onSource}
        options={[
          { value: "search", id: "source-search", label: "Index search", disabled: !canSearch },
          { value: "bundle", id: "source-bundle", label: "Bundle file" },
        ]}
      />
      {/* Only a search sends anything, and only a build without a server needs to say why not. */}
      {(!canSearch || source === "search") && (
        <details id="source-details">
          <summary id="source-summary">{canSearch ? "What search sends" : "Why index search is off"}</summary>
          <p id="source-note" className="hint">
            {canSearch
              ? "Searching sends only the photo's global hash and the processing settings to the index server."
              : OFFLINE_NOTE}
          </p>
        </details>
      )}
      {children}
    </details>
  );
}
