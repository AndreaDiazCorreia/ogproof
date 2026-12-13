// The device signing key. Only the 32-byte seed is stored, in this browser's IndexedDB.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { Base64Url, LocalSigner, Sha256Hex } from "#contract";
import { createLocalSigner, decodeBase64Url, generateSigningSeed, SIGNING_SEED_LENGTH } from "#registry";

const DATABASE = "ogproof-device-key";
const STORE = "keys";
const SEED_KEY = "signing-seed";

export interface DeviceKey {
  readonly signer: LocalSigner;
  readonly fingerprint: Sha256Hex;
  /** "session": held in memory only, lost when the page closes or reloads. */
  readonly mode: "persistent" | "session";
}

/** Storage cannot be opened at all, so no saved key can be read or written. */
class StorageUnavailable extends Error {}

export function keyFingerprint(publicKey: Base64Url): Sha256Hex {
  return bytesToHex(sha256(decodeBase64Url(publicKey)!));
}

/**
 * Loads or creates the saved key. Falls back to a session key only when storage
 * cannot be opened. Any later failure is thrown: a saved key is never replaced.
 */
export async function loadDeviceKey(storage: IDBFactory | undefined): Promise<DeviceKey> {
  try {
    return toDeviceKey(await readOrCreateSeed(storage), "persistent");
  } catch (error) {
    if (!(error instanceof StorageUnavailable)) throw error;
    return toDeviceKey(generateSigningSeed(), "session");
  }
}

/** One key per page. A failed load is not cached, so the next call retries. */
export function createKeyLoader(storage: IDBFactory | undefined): () => Promise<DeviceKey> {
  let loading: Promise<DeviceKey> | undefined;
  return () =>
    (loading ??= loadDeviceKey(storage).catch((error: unknown) => {
      loading = undefined;
      throw error;
    }));
}

function toDeviceKey(seed: Uint8Array, mode: DeviceKey["mode"]): DeviceKey {
  const signer = createLocalSigner(seed);
  seed.fill(0);
  return { signer, mode, fingerprint: keyFingerprint(signer.publicKey) };
}

async function readOrCreateSeed(storage: IDBFactory | undefined): Promise<Uint8Array> {
  const database = await open(storage);
  try {
    const seed = await readOrAdd(database, generateSigningSeed());
    if (!(seed instanceof Uint8Array) || seed.length !== SIGNING_SEED_LENGTH) {
      throw new Error("The saved signing key is unreadable. It was not replaced.");
    }
    return seed;
  } finally {
    database.close();
  }
}

function open(storage: IDBFactory | undefined): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const unavailable = () => reject(new StorageUnavailable("IndexedDB is unavailable."));
    if (!storage) return unavailable();
    try {
      const request = storage.open(DATABASE, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = unavailable;
    } catch {
      unavailable();
    }
  });
}

/**
 * Read and write share one readwrite transaction. IndexedDB serializes those
 * across tabs, so every caller ends up with the first seed that was committed.
 */
function readOrAdd(database: IDBDatabase, candidate: Uint8Array): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE, "readwrite", { durability: "strict" });
    const store = transaction.objectStore(STORE);
    const read = store.get(SEED_KEY);
    let seed: unknown;
    read.onsuccess = () => {
      seed = read.result;
      if (seed === undefined) {
        seed = candidate;
        store.add(candidate, SEED_KEY);
      }
    };
    transaction.oncomplete = () => resolve(seed);
    transaction.onabort = () =>
      reject(new Error("The signing key could not be read or saved. Nothing was replaced."));
  });
}
