// The publication queue, without the DOM. A registration is saved before it is
// sent and removed only after the server acknowledges it, so a lost connection
// or a reload leaves it pending. Every attempt sends the manifest signed once.
// Storage is the source of truth: an entry removed here or in another tab is
// never sent again, and one that cannot be removed stays on screen.
import type { ContractError, Manifest, RegistrationReceipt, Result, Sha256Hex } from "#contract";
import { checkManifestIntegrity } from "#registry";
import { APP_POLICY, APP_PROFILE } from "./app-config.ts";
import { parseBundle } from "./bundle.ts";
import type { PendingEntry, PendingStore } from "./pending-store.ts";

export interface PendingItem extends PendingEntry {
  readonly manifest: Manifest;
  /** Signed with a profile or policy this app no longer uses. The server still accepts it. */
  readonly outdated: boolean;
  /** Why the last attempt brought no acknowledgment; null before any attempt. */
  readonly error: ContractError | null;
}

export interface QueueState {
  readonly mode: PendingStore["mode"];
  readonly items: readonly PendingItem[];
  readonly sending: boolean;
  /** Stored entries that fail the integrity check, dropped when they were read. */
  readonly dropped: number;
  /** The queue itself failed: saving, reading or removing an entry. */
  readonly problem: string | null;
}

export interface QueuePorts {
  readonly store: PendingStore;
  readonly submit: (manifest: Manifest) => Promise<Result<RegistrationReceipt>>;
  readonly now: () => Date;
  readonly show: (state: QueueState) => void;
  /** Called for each acknowledgment, from a direct publish or a retry. */
  readonly acknowledged: (receipt: RegistrationReceipt) => void;
}

export function createPublishQueue({ store, submit, now, show, acknowledged }: QueuePorts) {
  const items = new Map<Sha256Hex, PendingItem>();
  /** Shared by publishing and retries, so one registration is never sent twice at once. */
  const inFlight = new Map<Sha256Hex, Promise<Result<RegistrationReceipt>>>();
  const dropped = new Set<Sha256Hex>();
  /** Entries storage refused to save: kept on screen and sent from memory only. */
  const unsaved = new Set<Sha256Hex>();
  let problem: string | null = null;
  let retrying: Promise<void> | null = null;

  function render(): void {
    show({
      mode: store.mode,
      items: [...items.values()].sort((a, b) => a.queuedAt.localeCompare(b.queuedAt)),
      sending: inFlight.size > 0,
      dropped: dropped.size,
      problem,
    });
  }

  function report(error: unknown): void {
    problem = error instanceof Error ? error.message : "The pending registrations could not be saved.";
  }

  function toItem(entry: PendingEntry): PendingItem | null {
    const parsed = parseBundle(entry.bundleText);
    const checked = parsed.ok ? checkManifestIntegrity(parsed.value.manifest) : null;
    if (!checked?.ok || checked.value.registrationId !== entry.registrationId) return null;
    const { profile, policy } = checked.value.payload;
    const outdated = JSON.stringify(profile) !== JSON.stringify(APP_PROFILE) || JSON.stringify(policy) !== JSON.stringify(APP_POLICY);
    return { ...entry, manifest: checked.value, outdated, error: items.get(entry.registrationId)?.error ?? null };
  }

  /** Makes the list match storage. Null when storage cannot be read. */
  async function sync(): Promise<Set<Sha256Hex> | null> {
    let entries: PendingEntry[];
    try {
      entries = await store.list();
    } catch (error) {
      report(error);
      return null;
    }
    const stored = new Set<Sha256Hex>();
    for (const entry of entries) {
      const item = toItem(entry);
      if (!item) {
        dropped.add(entry.registrationId);
        await store.remove(entry.registrationId).catch(report);
        continue;
      }
      stored.add(entry.registrationId);
      items.set(entry.registrationId, item);
    }
    for (const id of items.keys()) if (!stored.has(id) && !unsaved.has(id)) items.delete(id);
    return stored;
  }

  async function load(): Promise<void> {
    await sync();
    render();
  }

  function attempt(item: PendingItem): Promise<Result<RegistrationReceipt>> {
    const running = inFlight.get(item.registrationId);
    if (running) return running;
    const request = (async () => {
      let result: Result<RegistrationReceipt>;
      try {
        result = await submit(item.manifest);
      } catch (error) {
        const message = error instanceof Error ? error.message : "The request failed.";
        result = { ok: false, error: { code: "network_error", message } };
      }
      if (result.ok && result.value.registrationId === item.registrationId) {
        acknowledged(result.value);
        await forget(item.registrationId);
      } else {
        const current = items.get(item.registrationId);
        const error = result.ok
          ? { code: "invalid_response" as const, message: "The acknowledgment names another registration." }
          : result.error;
        if (current) items.set(item.registrationId, { ...current, error });
      }
      return result;
    })().finally(() => {
      inFlight.delete(item.registrationId);
      render();
    });
    inFlight.set(item.registrationId, request);
    render();
    return request;
  }

  /** Leaves the list only once storage no longer holds the entry. */
  async function forget(registrationId: Sha256Hex): Promise<boolean> {
    try {
      await store.remove(registrationId);
    } catch (error) {
      report(error);
      return false;
    }
    items.delete(registrationId);
    unsaved.delete(registrationId);
    return true;
  }

  /** Saves the registration first, so it survives a failed attempt or a reload. */
  async function send(
    manifest: Manifest,
    bundleText: string,
    label: string,
  ): Promise<Result<RegistrationReceipt>> {
    let item = items.get(manifest.registrationId);
    if (!item) {
      const entry = { registrationId: manifest.registrationId, bundleText, label, queuedAt: now().toISOString() };
      try {
        await store.put(entry);
      } catch (error) {
        report(error);
        unsaved.add(entry.registrationId);
      }
      item = { ...entry, manifest, outdated: false, error: null };
      items.set(item.registrationId, item);
    }
    return attempt(item);
  }

  /** One run at a time; a request during a run waits for it instead of sending twice. */
  function retryAll(): Promise<void> {
    // finally runs after the assignment even when there is nothing to send.
    retrying ??= sendAll().finally(() => {
      retrying = null;
    });
    return retrying;
  }

  async function sendAll(): Promise<void> {
    if ((await sync()) === null) return render();
    render();
    for (const id of [...items.keys()]) {
      // Removed meanwhile, here or in another tab: never sent.
      const stored = await sync();
      const item = items.get(id);
      if (stored === null) return render();
      if (item && (stored.has(id) || unsaved.has(id))) await attempt(item);
    }
  }

  async function discard(registrationId: Sha256Hex): Promise<void> {
    if (!items.has(registrationId)) return;
    await forget(registrationId);
    render();
  }

  return { load, send, retryAll, discard };
}
