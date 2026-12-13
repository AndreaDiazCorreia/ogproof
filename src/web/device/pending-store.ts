// Registrations waiting to be published, kept in this browser's IndexedDB so a
// reload or a lost connection does not lose a manifest that was signed once.
import type { Sha256Hex } from "#contract";

const DATABASE = "ogproof-pending";
const STORE = "manifests";

export interface PendingEntry {
  readonly registrationId: Sha256Hex;
  /** The exact bundle built at registration. Sending it again never signs again. */
  readonly bundleText: string;
  /** The photo's file name, kept on this device only, to tell entries apart. */
  readonly label: string;
  readonly queuedAt: string;
}

export interface PendingStore {
  /** "session": held in memory only, lost when the page closes or reloads. */
  readonly mode: "persistent" | "session";
  readonly list: () => Promise<PendingEntry[]>;
  readonly has: (registrationId: Sha256Hex) => Promise<boolean>;
  readonly put: (entry: PendingEntry) => Promise<void>;
  readonly remove: (registrationId: Sha256Hex) => Promise<void>;
}

export function createMemoryPendingStore(): PendingStore {
  const entries = new Map<Sha256Hex, PendingEntry>();
  return {
    mode: "session",
    list: async () => [...entries.values()],
    has: async (registrationId) => entries.has(registrationId),
    put: async (entry) => void entries.set(entry.registrationId, entry),
    remove: async (registrationId) => void entries.delete(registrationId),
  };
}

/** Falls back to memory only when IndexedDB cannot be opened; later failures throw. */
export async function openPendingStore(storage: IDBFactory | undefined): Promise<PendingStore> {
  let database: IDBDatabase;
  try {
    database = await open(storage);
  } catch {
    return createMemoryPendingStore();
  }
  const run = <T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(STORE, mode, { durability: "strict" });
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(new Error("The pending registrations could not be read or saved."));
    });
  return {
    mode: "persistent",
    list: async () => (await run("readonly", (store) => store.getAll())) as PendingEntry[],
    has: async (registrationId) => (await run("readonly", (store) => store.count(registrationId))) > 0,
    put: async (entry) => void (await run("readwrite", (store) => store.put(entry))),
    remove: async (registrationId) => void (await run("readwrite", (store) => store.delete(registrationId))),
  };
}

function open(storage: IDBFactory | undefined): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!storage) return reject(new Error("IndexedDB is unavailable."));
    try {
      const request = storage.open(DATABASE, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "registrationId" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error("IndexedDB could not be opened."));
    } catch (error) {
      reject(error);
    }
  });
}
