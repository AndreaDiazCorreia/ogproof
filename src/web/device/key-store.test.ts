import assert from "node:assert/strict";
import { test } from "node:test";
import { createKeyLoader, loadDeviceKey } from "./key-store.ts";

interface FakeOptions {
  openFails?: boolean;
  /** Number of upcoming transactions that abort. */
  aborts?: number;
}

/**
 * The part of IndexedDB the key store uses. Like the real one, readwrite
 * transactions on a store run one at a time and aborted writes are discarded.
 */
function fakeStorage(options: FakeOptions = {}) {
  const records = new Map<string, unknown>();
  let queue = Promise.resolve();
  const later = (run: () => void) => setImmediate(run);

  function transaction() {
    const writes = new Map<string, unknown>();
    const pending: (() => void)[] = [];
    const handle = {
      oncomplete: () => {},
      onabort: () => {},
      objectStore: () => ({
        get(key: string) {
          const request = { result: undefined as unknown, onsuccess: () => {} };
          pending.push(() => {
            request.result = structuredClone(records.get(key));
            request.onsuccess();
          });
          return request;
        },
        add(value: unknown, key: string) {
          assert.ok(!records.has(key), "add must never overwrite");
          writes.set(key, structuredClone(value));
        },
      }),
    };
    queue = queue.then(
      () =>
        new Promise<void>((done) =>
          later(() => {
            for (const request of pending) request();
            later(() => {
              if (options.aborts) {
                options.aborts--;
                handle.onabort();
              } else {
                for (const [key, value] of writes) records.set(key, value);
                handle.oncomplete();
              }
              done();
            });
          }),
        ),
    );
    return handle;
  }

  const storage = {
    open() {
      const request = {
        result: { createObjectStore: () => {}, transaction, close: () => {} },
        onupgradeneeded: () => {},
        onsuccess: () => {},
        onerror: () => {},
      };
      later(() => (options.openFails ? request.onerror() : request.onsuccess()));
      return request;
    },
  } as unknown as IDBFactory;
  return { storage, records, options };
}

test("concurrent first loads, as from two tabs, agree on one key that is reused", async () => {
  const { storage, records } = fakeStorage();
  const [first, second] = await Promise.all([loadDeviceKey(storage), loadDeviceKey(storage)]);
  const reloaded = await loadDeviceKey(storage);
  assert.equal(first.mode, "persistent");
  assert.equal(second.signer.publicKey, first.signer.publicKey);
  assert.equal(reloaded.signer.publicKey, first.signer.publicKey);
  assert.equal(records.size, 1);
  assert.match(first.fingerprint, /^[0-9a-f]{64}$/);
});

test("unavailable storage gives an explicit session key, stable within the page", async () => {
  for (const storage of [undefined, fakeStorage({ openFails: true }).storage]) {
    const load = createKeyLoader(storage);
    const key = await load();
    assert.equal(key.mode, "session");
    assert.equal(await load(), key);
    assert.notEqual((await createKeyLoader(storage)()).signer.publicKey, key.signer.publicKey);
  }
});

test("an unreadable saved key is reported and left in place", async () => {
  const { storage, records } = fakeStorage();
  records.set("signing-seed", "damaged");
  await assert.rejects(loadDeviceKey(storage), /unreadable/);
  assert.equal(records.get("signing-seed"), "damaged");
});

test("a failed transaction is not replaced by a session key and can be retried", async () => {
  const { storage, records, options } = fakeStorage();
  const saved = await loadDeviceKey(storage);
  options.aborts = 1;
  const load = createKeyLoader(storage);
  await assert.rejects(load(), /could not be read or saved/);
  assert.equal((await load()).signer.publicKey, saved.signer.publicKey);
  assert.equal(records.size, 1);
});
