// Verify screen logic, without the DOM. A photo is only compared with a verified bundle.
// The user chose that reference, so regions are inspected at any global distance.
import type { FingerprintSet, Result, VerifiedReference } from "#contract";
import { inspectRegions } from "#engine";
import type { DecodedImage, RegionalInspection } from "#engine";
import { APP_POLICY } from "./app-config.ts";
import { MAX_BUNDLE_BYTES, verifyBundle } from "./bundle.ts";
import type { VerifiedBundle } from "./bundle.ts";
import type { PickedFile } from "./register-flow.ts";

export interface QueryPhoto {
  /** Upright pixels for display. The flow hands them to the view and keeps nothing. */
  readonly image: DecodedImage;
  readonly fingerprints: FingerprintSet;
}

export type BundleState =
  | { readonly status: "working" }
  | { readonly status: "verified"; readonly bundle: VerifiedBundle }
  | { readonly status: "error"; readonly message: string };

export type QueryState =
  /** No verified reference, so no photo can be chosen. */
  | { readonly status: "locked" }
  | { readonly status: "ready" }
  | { readonly status: "working" }
  | { readonly status: "compared"; readonly result: RegionalInspection; readonly image: DecodedImage }
  | { readonly status: "error"; readonly message: string };

export interface VerifyPorts {
  readonly readPhoto: (photo: Uint8Array) => Promise<Result<QueryPhoto>>;
  readonly showBundle: (state: BundleState) => void;
  readonly showQuery: (state: QueryState) => void;
}

export function createVerifyFlow({ readPhoto, showBundle, showQuery }: VerifyPorts) {
  let latestBundle = 0;
  let latestQuery = 0;
  let reference: VerifiedReference | null = null;

  async function selectBundle(file: PickedFile): Promise<void> {
    const selection = ++latestBundle;
    latestQuery++;
    reference = null;
    showQuery({ status: "locked" });
    showBundle({ status: "working" });
    try {
      if (file.size > MAX_BUNDLE_BYTES) throw new Error("The bundle file is too large.");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      const verified = await verifyBundle(text);
      if (selection !== latestBundle) return;
      if (!verified.ok) return showBundle({ status: "error", message: verified.error.message });
      reference = verified.value.reference;
      showBundle({ status: "verified", bundle: verified.value });
      showQuery({ status: "ready" });
    } catch (error) {
      if (selection === latestBundle) showBundle({ status: "error", message: describe(error) });
    }
  }

  async function selectPhoto(file: PickedFile): Promise<void> {
    const verified = reference;
    if (!verified) return;
    const selection = ++latestQuery;
    showQuery({ status: "working" });
    try {
      const photo = await readPhoto(new Uint8Array(await file.arrayBuffer()));
      if (selection !== latestQuery) return;
      if (!photo.ok) return showQuery({ status: "error", message: photo.error.message });
      const inspected = inspectRegions({
        query: photo.value.fingerprints,
        reference: verified,
        policy: APP_POLICY,
      });
      if (!inspected.ok) return showQuery({ status: "error", message: inspected.error.message });
      showQuery({ status: "compared", result: inspected.value, image: photo.value.image });
    } catch (error) {
      if (selection === latestQuery) showQuery({ status: "error", message: describe(error) });
    }
  }

  return { selectBundle, selectPhoto };
}

const describe = (error: unknown) =>
  error instanceof Error ? error.message : "The file could not be processed.";
