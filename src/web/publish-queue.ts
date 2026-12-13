// The publication queue, without the DOM. A registration is saved before it is
// sent and removed only after the server acknowledges it, so a lost connection
// or a reload leaves it pending. Every attempt sends the manifest signed once.
import type { ContractError, Manifest, RegistrationReceipt, Result, Sha256Hex } from "#contract";
import { verifyBundle } from "./bundle.ts";
import type { PendingEntry, PendingStore } from "./pending-store.ts";

export interface PendingItem extends PendingEntry {
  readonly manifest: Manifest;
  /** Why the last attempt brought no acknowledgment; null before any attempt. */
  readonly error: ContractError | null;
}

export interface QueueState {
  readonly mode: PendingStore["mode"];
  readonly items: readonly PendingItem[];
  readonly sending: boolean;
  /** Stored entries that no longer verify, dropped when the queue was loaded. */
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
  let sending = 0;
  let dropped = 0;
  let problem: string | null = null;
  let retrying: Promise<void> | null = null;

  function render(): void {
    show({
      mode: store.mode,
      items: [...items.values()].sort((a, b) => a.queuedAt.localeCompare(b.queuedAt)),
      sending: sending > 0,
      dropped,
      problem,
    });
  }

  function report(error: unknown): void {
    problem = error instanceof Error ? error.message : "The pending registrations could not be saved.";
  }

  async function load(): Promise<void> {
    try {
      for (const entry of await store.list()) {
        const verified = await verifyBundle(entry.bundleText);
        const manifest = verified.ok ? verified.value.reference.manifest : null;
        if (!manifest || manifest.registrationId !== entry.registrationId) {
          dropped++;
          await store.remove(entry.registrationId);
          continue;
        }
        items.set(entry.registrationId, { ...entry, manifest, error: null });
      }
    } catch (error) {
      report(error);
    }
    render();
  }

  async function attempt(item: PendingItem): Promise<Result<RegistrationReceipt>> {
    sending++;
    render();
    let result: Result<RegistrationReceipt>;
    try {
      result = await submit(item.manifest);
    } catch (error) {
      const message = error instanceof Error ? error.message : "The request failed.";
      result = { ok: false, error: { code: "network_error", message } };
    }
    sending--;
    if (result.ok && result.value.registrationId === item.registrationId) {
      items.delete(item.registrationId);
      try {
        await store.remove(item.registrationId);
      } catch (error) {
        report(error);
      }
      acknowledged(result.value);
    } else if (items.has(item.registrationId)) {
      const error = result.ok
        ? { code: "invalid_response" as const, message: "The acknowledgment names another registration." }
        : result.error;
      items.set(item.registrationId, { ...item, error });
    }
    render();
    return result;
  }

  /** Saves the registration first, so it survives a failed attempt or a reload. */
  async function send(
    manifest: Manifest,
    bundleText: string,
    label: string,
  ): Promise<Result<RegistrationReceipt>> {
    const existing = items.get(manifest.registrationId);
    const item: PendingItem = existing ?? {
      registrationId: manifest.registrationId,
      bundleText,
      label,
      queuedAt: now().toISOString(),
      manifest,
      error: null,
    };
    if (!existing) {
      items.set(item.registrationId, item);
      try {
        await store.put({ registrationId: item.registrationId, bundleText, label, queuedAt: item.queuedAt });
      } catch (error) {
        report(error);
      }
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
    for (const item of [...items.values()]) await attempt(item);
  }

  async function discard(registrationId: Sha256Hex): Promise<void> {
    if (!items.delete(registrationId)) return;
    try {
      await store.remove(registrationId);
    } catch (error) {
      report(error);
    }
    render();
  }

  return { load, send, retryAll, discard, has: (id: Sha256Hex) => items.has(id) };
}
