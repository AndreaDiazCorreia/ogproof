import assert from "node:assert/strict";
import { test } from "node:test";
import type { Manifest, RegistrationReceipt, Result } from "#contract";
import { createManifest, supportedProfile } from "#registry";
import { LEGACY_POLICY, signLegacyManifest } from "../../../tests/fixtures/legacy-manifest.ts";
import { fingerprints as photoFingerprints } from "../../../tests/fixtures/fingerprints.ts";
import { serializeBundle } from "../index/bundle.ts";
import { loadDeviceKey } from "../device/key-store.ts";
import { createMemoryPendingStore } from "../device/pending-store.ts";
import type { PendingStore } from "../device/pending-store.ts";
import { createPublishQueue } from "./publish-queue.ts";
import type { QueueState } from "./publish-queue.ts";

const fingerprints = (red: number) => photoFingerprints(8, red);

async function signed(red: number, set = fingerprints(red)): Promise<Manifest> {
  const key = await loadDeviceKey(undefined);
  const result = await createManifest({ fingerprints: set, signer: key.signer });
  assert.ok(result.ok);
  return result.value;
}

const receiptFor = (manifest: Manifest): RegistrationReceipt => ({
  status: "registered",
  registrationId: manifest.registrationId,
  disposition: "created",
  receivedAt: "2026-12-13T19:00:00.000Z",
  reportedTimestamp: { status: "pending" },
});

const offline: Result<never> = { ok: false, error: { code: "network_error", message: "offline" } };

/** A server that is down until it is turned on, recording every manifest it receives. */
function server() {
  const received: string[] = [];
  let online = false;
  return {
    received,
    setOnline: (value: boolean) => void (online = value),
    submit: async (manifest: Manifest): Promise<Result<RegistrationReceipt>> => {
      received.push(JSON.stringify(manifest));
      return online ? { ok: true, value: receiptFor(manifest) } : offline;
    },
  };
}

function queueOn(store: PendingStore, submit: (manifest: Manifest) => Promise<Result<RegistrationReceipt>>) {
  const states: QueueState[] = [];
  const receipts: RegistrationReceipt[] = [];
  const queue = createPublishQueue({
    store,
    submit,
    now: () => new Date("2026-12-13T19:00:00.000Z"),
    show: (state) => states.push(state),
    acknowledged: (receipt) => receipts.push(receipt),
  });
  return { queue, receipts, state: () => states.at(-1)! };
}

test("a registration is saved before it is sent and kept when the attempt fails", async () => {
  const manifest = await signed(1);
  const store = createMemoryPendingStore();
  let savedDuringSend = false;
  const { queue, state } = queueOn(store, async () => {
    savedDuringSend = (await store.list()).length === 1;
    return offline;
  });
  const result = await queue.send(manifest, serializeBundle({ manifest }), "photo.jpg");
  assert.equal(result.ok, false);
  assert.equal(savedDuringSend, true);
  assert.deepEqual(
    state().items.map(({ registrationId, label, error }) => [registrationId, label, error?.code]),
    [[manifest.registrationId, "photo.jpg", "network_error"]],
  );
  assert.equal((await store.list()).length, 1);
});

test("after a reload, the retry sends the same signed manifest and then forgets it", async () => {
  const manifest = await signed(2);
  const store = createMemoryPendingStore();
  const down = server();
  await queueOn(store, down.submit).queue.send(manifest, serializeBundle({ manifest }), "photo.jpg");

  const up = server();
  up.setOnline(true);
  const reloaded = queueOn(store, up.submit);
  await reloaded.queue.load();
  assert.equal(reloaded.state().items.length, 1);
  await reloaded.queue.retryAll();

  assert.deepEqual(up.received, down.received, "no new signature or time");
  assert.deepEqual(reloaded.receipts.map(({ registrationId }) => registrationId), [manifest.registrationId]);
  assert.deepEqual(reloaded.state().items, []);
  assert.deepEqual(await store.list(), []);
});

test("concurrent retries send each pending registration once", async () => {
  const manifest = await signed(3);
  const store = createMemoryPendingStore();
  const backend = server();
  const { queue } = queueOn(store, backend.submit);
  await queue.send(manifest, serializeBundle({ manifest }), "a.jpg");
  backend.setOnline(true);
  backend.received.length = 0;
  await Promise.all([queue.retryAll(), queue.retryAll(), queue.retryAll()]);
  assert.equal(backend.received.length, 1);
});

test("a retry on an empty queue does not block later retries", async () => {
  const manifest = await signed(11);
  const backend = server();
  const { queue, state } = queueOn(createMemoryPendingStore(), backend.submit);
  await queue.retryAll();
  await queue.send(manifest, serializeBundle({ manifest }), "a.jpg");
  backend.setOnline(true);
  await queue.retryAll();
  assert.deepEqual(state().items, []);
  assert.equal(backend.received.length, 2);
});

test("sending the same registration twice keeps one entry", async () => {
  const manifest = await signed(4);
  const store = createMemoryPendingStore();
  const { queue, state } = queueOn(store, server().submit);
  await queue.send(manifest, serializeBundle({ manifest }), "a.jpg");
  await queue.send(manifest, serializeBundle({ manifest }), "a.jpg");
  assert.equal(state().items.length, 1);
  assert.equal((await store.list()).length, 1);
});

test("stored entries that no longer verify are dropped and counted", async () => {
  const manifest = await signed(5);
  const store = createMemoryPendingStore();
  const tampered = serializeBundle({ manifest }).replace('"lumaVariance":100', '"lumaVariance":101');
  await store.put({ registrationId: manifest.registrationId, bundleText: tampered, label: "x", queuedAt: "t" });
  const other = await signed(6);
  await store.put({
    registrationId: manifest.registrationId.replace(/^./, (first) => (first === "f" ? "e" : "f")),
    bundleText: serializeBundle({ manifest: other }),
    label: "y",
    queuedAt: "t",
  });
  const { queue, state } = queueOn(store, server().submit);
  await queue.load();
  assert.equal(state().dropped, 2);
  assert.deepEqual(state().items, []);
  assert.deepEqual(await store.list(), []);
});

test("an acknowledgment for another registration leaves the entry pending", async () => {
  const manifest = await signed(7);
  const other = await signed(8);
  const { queue, state, receipts } = queueOn(createMemoryPendingStore(), async () => ({
    ok: true,
    value: receiptFor(other),
  }));
  const result = await queue.send(manifest, serializeBundle({ manifest }), "a.jpg");
  assert.ok(!result.ok);
  assert.equal(result.error.code, "invalid_response");
  assert.deepEqual(receipts, []);
  assert.equal(state().items[0]?.error?.code, "invalid_response");
});

test("a failing store is reported without losing the attempt", async () => {
  const manifest = await signed(9);
  const broken: PendingStore = {
    mode: "persistent",
    list: async () => [],
    has: async () => false,
    put: async () => {
      throw new Error("Quota exceeded");
    },
    remove: async () => {},
  };
  const backend = server();
  backend.setOnline(true);
  const { queue, state, receipts } = queueOn(broken, backend.submit);
  const result = await queue.send(manifest, serializeBundle({ manifest }), "a.jpg");
  assert.equal(result.ok, true);
  assert.equal(receipts.length, 1);
  assert.equal(state().problem, "Quota exceeded");
});

test("a discarded entry is never sent again", async () => {
  const manifest = await signed(10);
  const store = createMemoryPendingStore();
  const backend = server();
  const { queue, state } = queueOn(store, backend.submit);
  await queue.send(manifest, serializeBundle({ manifest }), "a.jpg");
  await queue.discard(manifest.registrationId);
  backend.received.length = 0;
  await queue.retryAll();
  assert.deepEqual(backend.received, []);
  assert.deepEqual(state().items, []);
  assert.deepEqual(await store.list(), []);
});

test("an entry removed in storage, here or in another tab, is never sent", async () => {
  const kept = await signed(12);
  const removed = await signed(13);
  const store = createMemoryPendingStore();
  const backend = server();
  const tab = queueOn(store, backend.submit);
  await tab.queue.send(kept, serializeBundle({ manifest: kept }), "kept.jpg");
  await tab.queue.send(removed, serializeBundle({ manifest: removed }), "removed.jpg");

  const otherTab = queueOn(store, backend.submit);
  await otherTab.queue.load();
  await otherTab.queue.discard(removed.registrationId);

  backend.setOnline(true);
  backend.received.length = 0;
  await tab.queue.retryAll();
  assert.deepEqual(backend.received, [JSON.stringify(kept)]);
  assert.deepEqual(tab.state().items, []);
});

test("an entry removed while another is being sent is skipped", async () => {
  const first = await signed(14);
  const second = await signed(15);
  const store = createMemoryPendingStore();
  const sent: string[] = [];
  let online = false;
  const { queue } = queueOn(store, async (manifest) => {
    sent.push(manifest.registrationId);
    if (online && manifest.registrationId === first.registrationId) await store.remove(second.registrationId);
    return online ? { ok: true, value: receiptFor(manifest) } : offline;
  });
  await queue.send(first, serializeBundle({ manifest: first }), "1.jpg");
  await queue.send(second, serializeBundle({ manifest: second }), "2.jpg");
  online = true;
  sent.length = 0;
  await queue.retryAll();
  assert.deepEqual(sent, [first.registrationId]);
});

test("an entry with an earlier signed policy is kept unmarked and sent unchanged", async () => {
  const { signer } = await loadDeviceKey(undefined);
  const manifest = await signLegacyManifest(fingerprints(16), signer);
  assert.deepEqual(manifest.payload.policy, LEGACY_POLICY);
  const store = createMemoryPendingStore();
  await store.put({
    registrationId: manifest.registrationId,
    bundleText: serializeBundle({ manifest }),
    label: "old.jpg",
    queuedAt: "2026-12-13T18:00:00.000Z",
  });
  const backend = server();
  backend.setOnline(true);
  const { queue, state, receipts } = queueOn(store, backend.submit);
  await queue.load();
  assert.equal(state().dropped, 0);
  assert.equal(state().items[0]?.outdated, false);
  await queue.retryAll();
  assert.deepEqual(backend.received.map((sent) => JSON.parse(sent)), [manifest]);
  assert.deepEqual(receipts.map(({ registrationId }) => registrationId), [manifest.registrationId]);
});

test("an entry signed with another profile is kept, marked and still sent", async () => {
  const base = fingerprints(26);
  const manifest = await signed(26, { ...base, profile: supportedProfile(4), tiles: base.tiles.slice(0, 16) });
  const store = createMemoryPendingStore();
  await store.put({
    registrationId: manifest.registrationId,
    bundleText: serializeBundle({ manifest }),
    label: "old.jpg",
    queuedAt: "2026-12-13T18:00:00.000Z",
  });
  const backend = server();
  backend.setOnline(true);
  const { queue, state, receipts } = queueOn(store, backend.submit);
  await queue.load();
  assert.equal(state().dropped, 0);
  assert.equal(state().items[0]?.outdated, true);
  await queue.retryAll();
  assert.deepEqual(receipts.map(({ registrationId }) => registrationId), [manifest.registrationId]);
});

test("publishing during a retry sends the registration once", async () => {
  const manifest = await signed(17);
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let calls = 0;
  const store = createMemoryPendingStore();
  await store.put({
    registrationId: manifest.registrationId,
    bundleText: serializeBundle({ manifest }),
    label: "a.jpg",
    queuedAt: "2026-12-13T18:00:00.000Z",
  });
  const { queue } = queueOn(store, async (sent) => {
    calls++;
    await held;
    return { ok: true, value: receiptFor(sent) };
  });
  await queue.load();
  const retry = queue.retryAll();
  await new Promise((resolve) => setTimeout(resolve, 10));
  const direct = queue.send(manifest, serializeBundle({ manifest }), "a.jpg");
  release();
  const [, result] = await Promise.all([retry, direct]);
  assert.equal(result.ok, true);
  assert.equal(calls, 1);
});

test("an entry that cannot be removed from storage stays on screen", async () => {
  const manifest = await signed(18);
  const memory = createMemoryPendingStore();
  const stuck: PendingStore = { ...memory, remove: async () => Promise.reject(new Error("Storage is read-only")) };
  const backend = server();
  const { queue, state } = queueOn(stuck, backend.submit);
  await queue.send(manifest, serializeBundle({ manifest }), "a.jpg");
  await queue.discard(manifest.registrationId);
  assert.equal(state().items.length, 1, "a failed removal is not hidden");
  assert.equal(state().problem, "Storage is read-only");

  backend.setOnline(true);
  await queue.retryAll();
  assert.equal(state().items.length, 1, "acknowledged but still stored, so still listed");
  assert.equal(state().items[0]?.acknowledged, true);
});

test("publishing again after another tab removed the entry saves it again", async () => {
  const manifest = await signed(19);
  const store = createMemoryPendingStore();
  const backend = server();
  const tab = queueOn(store, backend.submit);
  await tab.queue.send(manifest, serializeBundle({ manifest }), "a.jpg");
  await queueOn(store, backend.submit).queue.discard(manifest.registrationId);
  assert.deepEqual(await store.list(), []);

  await tab.queue.send(manifest, serializeBundle({ manifest }), "a.jpg");
  assert.deepEqual((await store.list()).map(({ registrationId }) => registrationId), [manifest.registrationId]);
  const reloaded = queueOn(store, backend.submit);
  await reloaded.queue.load();
  assert.equal(reloaded.state().items.length, 1);
});

test("a retry reads the whole list once, then checks each entry by id", async () => {
  const memory = createMemoryPendingStore();
  let lists = 0;
  let checks = 0;
  const counted: PendingStore = {
    ...memory,
    list: () => (lists++, memory.list()),
    has: (id) => (checks++, memory.has(id)),
  };
  const { queue } = queueOn(counted, server().submit);
  for (const red of [20, 21, 22, 23, 24]) {
    const manifest = await signed(red);
    await queue.send(manifest, serializeBundle({ manifest }), `${red}.jpg`);
  }
  lists = 0;
  checks = 0;
  await queue.retryAll();
  assert.equal(lists, 1);
  assert.equal(checks, 5);
});

test("an acknowledged entry that storage keeps is not sent again, only removed", async () => {
  const manifest = await signed(25);
  const memory = createMemoryPendingStore();
  let removable = false;
  const store: PendingStore = {
    ...memory,
    remove: async (id) => {
      if (!removable) throw new Error("Storage is read-only");
      await memory.remove(id);
    },
  };
  const backend = server();
  backend.setOnline(true);
  const { queue, state } = queueOn(store, backend.submit);
  await queue.send(manifest, serializeBundle({ manifest }), "a.jpg");
  assert.equal(state().items[0]?.acknowledged, true);

  backend.received.length = 0;
  await queue.retryAll();
  assert.deepEqual(backend.received, []);
  assert.equal(state().items.length, 1);

  removable = true;
  await queue.retryAll();
  assert.deepEqual(backend.received, []);
  assert.deepEqual(state().items, []);
  assert.deepEqual(await memory.list(), []);
});

for (const operation of ["list", "has"] as const) {
  test(`a failed storage ${operation} blocks retries until the pending entry can be checked again`, async (t) => {
    const store = createMemoryPendingStore();
    const backend = server();
    const manifest = await signed(30);
    await queueOn(store, backend.submit).queue.send(manifest, serializeBundle({ manifest }), "pending.jpg");
    backend.setOnline(true);

    const failure = t.mock.method(store, operation, async () => {
      throw new Error("Storage unavailable");
    });
    const { queue, receipts, state } = queueOn(store, backend.submit);
    await queue.retryAll();
    assert.equal(state().problem, "Storage unavailable");
    assert.equal(state().sending, false);
    assert.equal(backend.received.length, 1);
    assert.equal(failure.mock.callCount(), 1);
    failure.mock.restore();
    assert.ok(await store.has(manifest.registrationId));
    await queue.retryAll();
    assert.deepEqual(backend.received, [JSON.stringify(manifest), JSON.stringify(manifest)]);
    assert.equal(receipts.length, 1);
    assert.deepEqual(await store.list(), []);
  });
}

test("a thrown submission leaves only that manifest pending and releases the retry lock", async () => {
  const store = createMemoryPendingStore();
  const first = await signed(31);
  const second = await signed(32);
  for (const manifest of [first, second]) {
    await queueOn(store, async () => offline).queue.send(manifest, serializeBundle({ manifest }), "pending.jpg");
  }
  let fail = true;
  const { queue, state, receipts } = queueOn(store, async (manifest) => {
    if (fail && manifest.registrationId === first.registrationId) throw new Error("Connection lost");
    return { ok: true, value: receiptFor(manifest) };
  });
  await queue.retryAll();
  assert.equal(state().sending, false);
  assert.deepEqual(state().items.map((item) => item.registrationId), [first.registrationId]);
  assert.deepEqual(state().items[0]?.error, { code: "network_error", message: "Connection lost" });
  fail = false;
  await queue.retryAll();
  assert.deepEqual(receipts.map((receipt) => receipt.registrationId), [second.registrationId, first.registrationId]);
  assert.deepEqual(state().items, []);
});
