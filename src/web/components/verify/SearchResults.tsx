import { SEARCH_MAX_HAMMING } from "../../config/app-config.ts";
import { describeSearch } from "../../views/index-view.ts";
import type { SearchState } from "../../flows/verify-flow.ts";
import { CandidateItem } from "./CandidateItem.tsx";

interface SearchResultsProps {
  readonly search: SearchState;
  readonly onSelect: (registrationId: string) => void;
  readonly onExpand: () => void;
  readonly onDownload: () => void;
  readonly onImport: () => void;
}

export function SearchResults({ search, onSelect, onExpand, onDownload, onImport }: SearchResultsProps) {
  const summary = describeSearch(search);
  return (
    <div id="search">
      <div aria-live="polite">
        <p id="search-headline">{summary.headline}</p>
        <div id="search-notes" className="hint">
          {summary.notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </div>
      </div>
      {search.cutoff === SEARCH_MAX_HAMMING && search.candidates.length === 0 && (
        <button id="expand-search" type="button" className="wide" onClick={onExpand}>
          Expand search for larger edits
        </button>
      )}
      <ul id="candidates">
        {search.candidates.map((candidate, position) => {
          const { registrationId } = candidate.bundle.reference.manifest;
          return (
            <CandidateItem
              key={registrationId}
              candidate={candidate}
              position={position}
              selected={registrationId === search.selected}
              onSelect={() => onSelect(registrationId)}
            />
          );
        })}
      </ul>
      {search.selected && (
        <details id="candidate-actions">
          <summary>Keep the selected reference</summary>
          <div className="actions">
            <button id="candidate-download" type="button" onClick={onDownload}>
              Download the selected bundle
            </button>
            <button id="candidate-import" type="button" onClick={onImport}>
              Use it as the imported bundle
            </button>
          </div>
        </details>
      )}
    </div>
  );
}
