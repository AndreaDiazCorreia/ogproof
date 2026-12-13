import type { QueueState } from "../../flows/publish-queue.ts";
import { describePending, describePendingItem } from "../../views/pending-view.ts";
import { Status } from "../ui/Status.tsx";

interface PendingPanelProps {
  readonly state: QueueState;
  readonly onSend: () => void;
  readonly onDiscard: (registrationId: string) => void;
}

/** Registrations saved in this browser and not yet acknowledged by the index. */
export function PendingPanel({ state, onSend, onDiscard }: PendingPanelProps) {
  const view = describePending(state);
  if (!view.shown) return null;
  return (
    <div id="pending" className="panel">
      <h2 id="pending-title">{view.title}</h2>
      <p id="pending-note" className="hint">
        {view.note}
      </p>
      <ul id="pending-list">
        {state.items.map((item) => {
          const { summary, shortId, notes } = describePendingItem(item);
          return (
            <li key={item.registrationId}>
              <p>{summary}</p>
              <button
                type="button"
                className="secondary"
                aria-label={`Remove ${shortId} from the pending list`}
                onClick={() => onDiscard(item.registrationId)}
              >
                Remove
              </button>
              {notes.map((note) => (
                <p key={note} className="error">
                  {note}
                </p>
              ))}
            </li>
          );
        })}
      </ul>
      <div className="actions">
        <button id="pending-send" type="button" disabled={!view.canSend} onClick={onSend}>
          Send now
        </button>
      </div>
      <Status id="pending-status" tone={view.tone} message={view.message} />
    </div>
  );
}
