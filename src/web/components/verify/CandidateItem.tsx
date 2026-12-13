import { describeCandidate } from "../../views/index-view.ts";
import { keyFingerprint } from "../../device/key-store.ts";
import type { Candidate } from "../../index/search.ts";
import { Terms } from "../ui/Terms.tsx";

interface CandidateItemProps {
  readonly candidate: Candidate;
  readonly position: number;
  readonly selected: boolean;
  readonly onSelect: () => void;
}

/** A thicker edge and the word "Selected" mark the choice, not color alone. */
export function CandidateItem({ candidate, position, selected, onSelect }: CandidateItemProps) {
  const { bundle, globalDistance } = candidate;
  const { registrationId, payload } = bundle.reference.manifest;
  const view = describeCandidate(candidate, position);
  return (
    <li>
      <button type="button" className="candidate" aria-pressed={selected} onClick={onSelect}>
        <span className="candidate-name">
          {view.name} · {view.shortId}
        </span>
        <span className="candidate-state">{selected ? "Selected" : "Compare"}</span>
        <span>{view.agreement}</span>
        <span className="hint">{view.claimed}</span>
      </button>
      {/* A timestamp problem must not stay folded away. */}
      <details open={bundle.timestamp.status === "error" || undefined}>
        <summary>Key and integrity</summary>
        <Terms
          rows={[
            ["Registration ID", registrationId],
            ["Global distance (computed here)", `${globalDistance} of 64 bits`],
            ["Manifest integrity", "Verified on this device"],
            ["Public key fingerprint (SHA-256)", keyFingerprint(payload.publicKey)],
            ["Device-declared time (signed, not a trusted timestamp)", payload.claimedAt ?? "Not declared"],
          ]}
        />
      </details>
    </li>
  );
}
