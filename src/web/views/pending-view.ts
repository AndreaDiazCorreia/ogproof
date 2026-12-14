// What the pending list shows, without the DOM.
import type { PendingItem, QueueState } from "../flows/publish-queue.ts";
import type { StatusTone } from "./stage-view.ts";

export interface PendingView {
  readonly shown: boolean;
  readonly title: string;
  readonly note: string;
  readonly canSend: boolean;
  readonly tone: StatusTone;
  readonly message: string;
}

export function describePending({ mode, items, sending, dropped, problem }: QueueState): PendingView {
  const notes = [
    sending ? "Sending..." : "",
    dropped > 0
      ? `${dropped} saved ${dropped === 1 ? "entry no longer verifies and was" : "entries no longer verify and were"} removed.`
      : "",
    problem ? `The pending list could not be saved: ${problem}` : "",
  ].filter(Boolean);
  return {
    shown: items.length > 0 || dropped > 0 || problem !== null,
    title: `Waiting to be published (${items.length})`,
    note:
      mode === "session"
        ? "Browser storage is unavailable, so this list is lost when the page closes. Download the bundles to keep them."
        : "Kept in this browser and sent again when the connection returns, every minute, or with Send now. Each attempt sends the manifest signed once: same registration ID, no new signature or time.",
    canSend: !sending && items.length > 0,
    tone: problem ? "error" : sending ? "working" : "idle",
    message: notes.join(" "),
  };
}

export interface PendingItemView {
  readonly summary: string;
  readonly shortId: string;
  /** Problems with this entry, each shown as its own line. */
  readonly notes: readonly string[];
}

export function describePendingItem({
  registrationId,
  label,
  queuedAt,
  outdated,
  error,
  acknowledged,
}: PendingItem): PendingItemView {
  const shortId = registrationId.slice(0, 12);
  return {
    summary: `${label || "Registration"} · ${shortId} · saved ${queuedAt.slice(0, 16).replace("T", " ")} UTC`,
    shortId,
    notes: [
      outdated
        ? "Signed with a processing profile this page no longer uses. The index still accepts it, but this page cannot compare against it."
        : "",
      acknowledged
        ? "Acknowledged by the index. Removing it from this browser failed and is retried; it is not sent again."
        : "",
      error ? `Last attempt: ${error.message}` : "",
    ].filter(Boolean),
  };
}
