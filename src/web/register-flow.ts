// Register screen logic, without the DOM. Only the latest selection may change the state.
import type { FingerprintSet, Manifest, Result } from "#contract";
import { createManifest } from "#registry";
import { APP_POLICY } from "./app-config.ts";
import { serializeBundle, verifyBundle } from "./bundle.ts";
import type { DeviceKey } from "./key-store.ts";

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

export interface RegisterPorts {
  readonly fingerprint: (photo: Uint8Array) => Promise<Result<FingerprintSet>>;
  readonly loadKey: () => Promise<DeviceKey>;
  readonly now: () => Date;
  readonly show: (state: RegisterState) => void;
}

export function createRegisterFlow({ fingerprint, loadKey, now, show }: RegisterPorts) {
  let latest = 0;
  let registration: Registration | null = null;

  async function select(file: PickedFile): Promise<void> {
    const selection = ++latest;
    const stale = () => selection !== latest;
    const fail = (message: string) => show({ status: "error", message });
    registration = null;
    show({ status: "working", message: "Fingerprinting the photo on this device..." });
    try {
      const fingerprints = await fingerprint(new Uint8Array(await file.arrayBuffer()));
      if (stale()) return;
      if (!fingerprints.ok) return fail(fingerprints.error.message);

      show({ status: "working", message: "Signing the registration on this device..." });
      const key = await loadKey();
      if (stale()) return;
      const manifest = await createManifest({
        fingerprints: fingerprints.value,
        policy: APP_POLICY,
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

  return { select, current: () => registration };
}
