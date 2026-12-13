import { useEffect, useRef, useState } from "react";
import type { DecodedImage } from "#engine";
import { serializeBundle } from "../index/bundle.ts";
import { openPendingStore } from "../device/pending-store.ts";
import { createPublishQueue } from "../flows/publish-queue.ts";
import type { QueueState } from "../flows/publish-queue.ts";
import { createRegisterFlow, NOT_PUBLISHED } from "../flows/register-flow.ts";
import type { Publication, RegisterState } from "../flows/register-flow.ts";
import { browserStorage, index, loadKey, readPhoto, saveBundle } from "../services.ts";

type PublishQueue = ReturnType<typeof createPublishQueue>;

const RETRY_INTERVAL_MS = 60_000;
/** The online event can fire before requests go through, so the retry waits a moment. */
const ONLINE_SETTLE_MS = 2_000;

/**
 * The Register screen's flow and its publication queue. Registrations are saved
 * before they are sent, so a failed or interrupted one is retried.
 */
export function useRegistration() {
  const [state, setState] = useState<RegisterState | null>(null);
  const [preview, setPreview] = useState<DecodedImage | null>(null);
  const [publication, setPublication] = useState<Publication>(NOT_PUBLISHED);
  const [pending, setPending] = useState<QueueState | null>(null);
  const queue = useRef<Promise<PublishQueue> | null>(null);

  const [flow] = useState(() => {
    const created = createRegisterFlow({
      fingerprint: async (bytes, show) => {
        const read = await readPhoto(bytes);
        if (!read.ok) return read;
        show(read.value.image);
        return { ok: true, value: read.value.fingerprints };
      },
      loadKey,
      now: () => new Date(),
      show: setState,
      showPreview: setPreview,
      submit: index
        ? async (manifest) => {
            if (!queue.current) throw new Error("The publication queue is not ready.");
            const pendingQueue = await queue.current;
            const current = created.current();
            const same = current?.manifest.registrationId === manifest.registrationId;
            return pendingQueue.send(
              manifest,
              same ? current.bundleText : serializeBundle({ manifest }),
              same ? current.fileName : "",
            );
          }
        : null,
      showPublication: setPublication,
    });
    return created;
  });

  useEffect(() => {
    if (!index) return;
    const client = index;
    let active = true;
    // StrictMode may restart this effect while IndexedDB is still opening.
    queue.current ??= openPendingStore(browserStorage()).then((store) =>
      createPublishQueue({
        store,
        submit: client.register,
        now: () => new Date(),
        show: setPending,
        acknowledged: flow.acknowledge,
      }),
    );
    const opened = queue.current;
    const retry = () => {
      void opened.then((created) => {
        if (active) return created.retryAll();
      });
    };
    retry();
    let settle: ReturnType<typeof setTimeout> | undefined;
    const online = () => {
      clearTimeout(settle);
      settle = setTimeout(retry, ONLINE_SETTLE_MS);
    };
    globalThis.addEventListener("online", online);
    const interval = setInterval(retry, RETRY_INTERVAL_MS);
    return () => {
      active = false;
      globalThis.removeEventListener("online", online);
      clearTimeout(settle);
      clearInterval(interval);
    };
  }, [flow]);

  return {
    state,
    preview,
    publication,
    pending,
    select: (file: File) => void flow.select(file),
    publish: () => void flow.publish(),
    download: () => {
      const registration = flow.current();
      if (registration) saveBundle(registration.bundleText, registration.manifest.registrationId);
    },
    sendPending: () => void queue.current?.then((created) => created.retryAll()),
    discardPending: (registrationId: string) =>
      void queue.current?.then((created) => created.discard(registrationId)),
  };
}
