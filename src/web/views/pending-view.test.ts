import assert from "node:assert/strict";
import { test } from "node:test";
import { describePending, describePendingItem } from "./pending-view.ts";
import type { PendingItem, QueueState } from "../flows/publish-queue.ts";

const item = (change: Partial<PendingItem> = {}): PendingItem =>
  ({
    registrationId: "0123456789abcdef0123",
    label: "photo.jpg",
    queuedAt: "2026-12-13T17:05:09.000Z",
    bundleText: "{}",
    outdated: false,
    error: null,
    acknowledged: false,
    ...change,
  }) as PendingItem;

const queue = (change: Partial<QueueState> = {}): QueueState => ({
  mode: "persistent",
  items: [],
  sending: false,
  dropped: 0,
  problem: null,
  ...change,
});

test("an empty queue with nothing to report stays hidden", () => {
  assert.equal(describePending(queue()).shown, false);
  assert.equal(describePending(queue({ dropped: 1 })).shown, true);
  assert.equal(describePending(queue({ problem: "Quota exceeded." })).shown, true);
});

test("sending disables Send now and says so", () => {
  const view = describePending(queue({ items: [item()], sending: true }));
  assert.equal(view.title, "Waiting to be published (1)");
  assert.equal(view.canSend, false);
  assert.equal(view.tone, "working");
  assert.equal(view.message, "Sending...");
  assert.equal(describePending(queue({ items: [item()] })).canSend, true);
});

test("a storage problem is an error and dropped entries are counted", () => {
  const view = describePending(queue({ dropped: 2, problem: "Quota exceeded." }));
  assert.equal(view.tone, "error");
  assert.equal(
    view.message,
    "2 saved entries no longer verify and were removed. The pending list could not be saved: Quota exceeded.",
  );
  assert.match(describePending(queue({ mode: "session" })).note, /lost when the page closes/);
});

test("an entry names its file, short ID and save time, then each problem", () => {
  const view = describePendingItem(
    item({ outdated: true, acknowledged: true, error: { code: "network_error", message: "Offline." } } as Partial<PendingItem>),
  );
  assert.equal(view.summary, "photo.jpg · 0123456789ab · saved 2026-12-13 17:05 UTC");
  assert.equal(view.shortId, "0123456789ab");
  assert.equal(view.notes.length, 3);
  assert.equal(view.notes[2], "Last attempt: Offline.");
  assert.deepEqual(describePendingItem(item({ label: "" })).notes, []);
  assert.match(describePendingItem(item({ label: "" })).summary, /^Registration · /);
});
