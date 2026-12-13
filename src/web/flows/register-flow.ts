// Register screen logic, without the DOM. Only the latest selection may change the state.
import type { ContractError, FingerprintSet, Manifest, RegistrationReceipt, Result } from "#contract";
import type { DecodedImage } from "#engine";
import { createManifest } from "#registry";
import { serializeBundle, verifyBundle } from "../index/bundle.ts";
import type { DeviceKey } from "../device/key-store.ts";

export type PickedFile = Pick<File, "name" | "size" | "arrayBuffer">;

export interface Registration {
  readonly manifest: Manifest;
  /** The exact download content, built once. Downloading never signs again. */
  readonly bundleText: string;
  readonly fileName: string;
  readonly key: Pick<DeviceKey, "fingerprint" | "mode">;
}

export type RegisterState =
  | { readonly status: "working"; readonly message: string }
  | { readonly status: "created"; readonly registration: Registration }
  | { readonly status: "error"; readonly message: string };

/** Publication of the current registration. It is registered only when there is a receipt. */
export interface Publication {
  readonly publishing: boolean;
  /** The last valid acknowledgment, kept when a later attempt fails. */
  readonly receipt: RegistrationReceipt | null;
  /** Why the last attempt brought no acknowledgment. */
  readonly error: ContractError | null;
}

export const NOT_PUBLISHED: Publication = { publishing: false, receipt: null, error: null };

export interface RegisterPorts {
  /** preview may be called with the decoded pixels, for display on this device only. */
  readonly fingerprint: (
    photo: Uint8Array,
    preview: (image: DecodedImage) => void,
  ) => Promise<Result<FingerprintSet>>;
  /** Null removes the earlier photo from the screen. */
  readonly showPreview?: (image: DecodedImage | null) => void;
  readonly loadKey: () => Promise<DeviceKey>;
  readonly now: () => Date;
  readonly show: (state: RegisterState) => void;
  /** Sends a manifest to the index. Null when this build has no server. */
  readonly submit: ((manifest: Manifest) => Promise<Result<RegistrationReceipt>>) | null;
  readonly showPublication: (publication: Publication) => void;
}

export function createRegisterFlow({
  fingerprint,
  loadKey,
  now,
  show,
  showPreview,
  submit,
  showPublication,
}: RegisterPorts) {
  let latest = 0;
  let registration: Registration | null = null;
  let publication = NOT_PUBLISHED;

  function update(next: Publication): void {
    publication = next;
    showPublication(next);
  }

  async function select(file: PickedFile): Promise<void> {
    const selection = ++latest;
    const stale = () => selection !== latest;
    const fail = (message: string) => show({ status: "error", message });
    registration = null;
    update(NOT_PUBLISHED);
    showPreview?.(null);
    show({ status: "working", message: "Fingerprinting the photo on this device..." });
    try {
      const fingerprints = await fingerprint(new Uint8Array(await file.arrayBuffer()), (image) => {
        if (!stale()) showPreview?.(image);
      });
      if (stale()) return;
      if (!fingerprints.ok) return fail(fingerprints.error.message);

      show({ status: "working", message: "Signing the registration on this device..." });
      const key = await loadKey();
      if (stale()) return;
      const manifest = await createManifest({
        fingerprints: fingerprints.value,
        signer: key.signer,
        claimedAt: now().toISOString(),
      });
      if (stale()) return;
      if (!manifest.ok) return fail(manifest.error.message);

      // Verify exactly what will be downloaded before calling it valid.
      const bundleText = serializeBundle({ manifest: manifest.value });
      const verified = await verifyBundle(bundleText);
      if (stale()) return;
      if (!verified.ok) return fail(verified.error.message);

      registration = {
        manifest: verified.value.reference.manifest,
        bundleText,
        fileName: file.name,
        key: { fingerprint: key.fingerprint, mode: key.mode },
      };
      show({ status: "created", registration });
    } catch (error) {
      if (!stale()) fail(error instanceof Error ? error.message : "Registration failed.");
    }
  }

  /** Only on request. Every attempt sends the manifest that was signed once. */
  async function publish(): Promise<void> {
    const target = registration;
    if (!target || !submit || publication.publishing) return;
    const { receipt } = publication;
    update({ publishing: true, receipt, error: null });
    let result: Result<RegistrationReceipt>;
    try {
      result = await submit(target.manifest);
    } catch (error) {
      const message = error instanceof Error ? error.message : "The request failed.";
      result = { ok: false, error: { code: "network_error", message } };
    }
    // An answer for an earlier photo says nothing about the current one.
    if (registration !== target) return;
    update(
      result.ok
        ? { publishing: false, receipt: result.value, error: null }
        : { publishing: false, receipt, error: result.error },
    );
  }

  /** An acknowledgment that arrived another way, such as a retry from the pending list. */
  function acknowledge(receipt: RegistrationReceipt): void {
    if (registration?.manifest.registrationId !== receipt.registrationId || publication.publishing) return;
    update({ publishing: false, receipt, error: null });
  }

  return { select, publish, acknowledge, current: () => registration };
}
