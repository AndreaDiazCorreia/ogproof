import assert from "node:assert/strict";
import { test } from "node:test";
import { openPendingStore } from "./pending-store.ts";

test("missing, blocked or failed IndexedDB opens fall back to an isolated session queue", async () => {
  const blocked = { open() { throw new Error("Access denied"); } } as unknown as IDBFactory;
  const failed = {
    open() {
      const request = { onerror: () => {} };
      queueMicrotask(() => request.onerror());
      return request;
    },
  } as unknown as IDBFactory;
  const entry = {
    registrationId: "a".repeat(64),
    bundleText: "{}",
    label: "local.jpg",
    queuedAt: "2026-12-13T17:00:00.000Z",
  };
  for (const storage of [undefined, blocked, failed]) {
    const store = await openPendingStore(storage);
    assert.equal(store.mode, "session");
    await store.put(entry);
    assert.ok(await store.has(entry.registrationId));
    assert.deepEqual(await store.list(), [entry]);
    assert.deepEqual(await (await openPendingStore(storage)).list(), []);
    await store.remove(entry.registrationId);
    assert.equal(await store.has(entry.registrationId), false);
  }
});
