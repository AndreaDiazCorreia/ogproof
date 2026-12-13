// Verify screen logic, without the DOM. A photo is only compared with a verified
// reference: an imported bundle, or a search candidate the user chooses. Either
// way the choice is explicit, so regions are inspected at any global distance.
import type { FingerprintSet, Result, Sha256Hex, VerifiedReference } from "#contract";
import { inspectRegions } from "#engine";
import type { DecodedImage, RegionalInspection } from "#engine";
import { APP_POLICY } from "./app-config.ts";
import { MAX_BUNDLE_BYTES, verifyBundle } from "./bundle.ts";
import type { VerifiedBundle } from "./bundle.ts";
import type { IndexClient } from "./index-client.ts";
import type { PickedFile } from "./register-flow.ts";
import { checkCandidates, searchQueryFor } from "./search.ts";
import type { CheckedCandidates } from "./search.ts";

export interface QueryPhoto {
  /** Upright pixels for display. Kept only while search candidates can be chosen. */
  readonly image: DecodedImage;
  readonly fingerprints: FingerprintSet;
}

export type VerifySource = "bundle" | "search";

export type BundleState =
  | { readonly status: "working" }
  | { readonly status: "verified"; readonly bundle: VerifiedBundle }
  | { readonly status: "error"; readonly message: string };

export interface SearchState extends CheckedCandidates {
  readonly truncated: boolean;
  readonly selected: Sha256Hex | null;
}

export type QueryState =
  /** No verified reference, so no photo can be chosen. */
  | { readonly status: "locked" }
  | { readonly status: "ready" }
  | { readonly status: "search-ready" }
  | { readonly status: "working" }
  | { readonly status: "searching" }
  | { readonly status: "searched" }
  | { readonly status: "compared"; readonly result: RegionalInspection; readonly image: DecodedImage }
  | { readonly status: "error"; readonly message: string };

export interface VerifyPorts {
  readonly readPhoto: (photo: Uint8Array) => Promise<Result<QueryPhoto>>;
  readonly showBundle: (state: BundleState) => void;
  readonly showQuery: (state: QueryState) => void;
  /** Null when this build has no server. */
  readonly search: IndexClient["search"] | null;
  readonly showSource: (source: VerifySource) => void;
  /** Null removes every candidate from the screen. */
  readonly showSearch: (state: SearchState | null) => void;
  /** The reference in use for the current source; null when there is none. */
  readonly showRecord: (record: VerifiedBundle | null) => void;
}

export function createVerifyFlow(ports: VerifyPorts) {
  const { readPhoto, showBundle, showQuery, search, showSource, showSearch, showRecord } = ports;
  let latestBundle = 0;
  let latestQuery = 0;
  let source: VerifySource = "bundle";
  let imported: VerifiedBundle | null = null;
  let found: { readonly photo: QueryPhoto; readonly results: SearchState } | null = null;
  let shownRecord: VerifiedBundle | null = null;

  /** Choosing the same candidate again shows it again, which retries its timestamp check. */
  function updateRecord(force = false): void {
    const record = source === "bundle" ? imported : (found && find(found.results, found.results.selected)?.bundle) ?? null;
    if (record === shownRecord && !force) return;
    shownRecord = record;
    showRecord(record);
  }

  /** Invalidates any request in progress and everything found by an earlier one. */
  function discardSearch(): number {
    found = null;
    showSearch(null);
    updateRecord();
    return ++latestQuery;
  }

  function setSource(next: VerifySource): void {
    if (next === source || (next === "search" && !search)) return;
    source = next;
    discardSearch();
    showSource(source);
    updateRecord();
    showQuery({ status: source === "search" ? "search-ready" : imported ? "ready" : "locked" });
  }

  async function selectBundle(file: PickedFile): Promise<void> {
    if (source !== "bundle") return;
    const selection = ++latestBundle;
    discardSearch();
    imported = null;
    updateRecord();
    showQuery({ status: "locked" });
    showBundle({ status: "working" });
    try {
      if (file.size > MAX_BUNDLE_BYTES) throw new Error("The bundle file is too large.");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      const verified = await verifyBundle(text);
      if (selection !== latestBundle) return;
      if (!verified.ok) return showBundle({ status: "error", message: verified.error.message });
      imported = verified.value;
      showBundle({ status: "verified", bundle: verified.value });
      updateRecord();
      // A search started meanwhile keeps the screen.
      if (source === "bundle") showQuery({ status: "ready" });
    } catch (error) {
      if (selection === latestBundle) showBundle({ status: "error", message: describe(error) });
    }
  }

  async function selectPhoto(file: PickedFile): Promise<void> {
    if (source === "search") return searchPhoto(file);
    const verified = imported?.reference;
    if (!verified) return;
    const selection = ++latestQuery;
    showQuery({ status: "working" });
    try {
      const photo = await readPhoto(new Uint8Array(await file.arrayBuffer()));
      if (selection !== latestQuery) return;
      if (!photo.ok) return showQuery({ status: "error", message: photo.error.message });
      compare(photo.value, verified);
    } catch (error) {
      if (selection === latestQuery) showQuery({ status: "error", message: describe(error) });
    }
  }

  async function searchPhoto(file: PickedFile): Promise<void> {
    if (!search) return;
    const selection = discardSearch();
    const stale = () => selection !== latestQuery;
    showQuery({ status: "searching" });
    try {
      const photo = await readPhoto(new Uint8Array(await file.arrayBuffer()));
      if (stale()) return;
      if (!photo.ok) return showQuery({ status: "error", message: photo.error.message });
      const response = await search(searchQueryFor(photo.value.fingerprints));
      if (stale()) return;
      if (!response.ok) {
        const message = `Search failed, so there is no result either way. ${response.error.message}`;
        return showQuery({ status: "error", message });
      }
      const checked = await checkCandidates(response.value.candidates, photo.value.fingerprints);
      if (stale()) return;
      const results = { ...checked, truncated: response.value.truncated, selected: null };
      found = { photo: photo.value, results };
      showSearch(results);
      showQuery({ status: "searched" });
    } catch (error) {
      if (!stale()) showQuery({ status: "error", message: describe(error) });
    }
  }

  /** Compares the photo already read with the chosen candidate. */
  function selectCandidate(registrationId: Sha256Hex): void {
    if (!found) return;
    const candidate = find(found.results, registrationId);
    if (!candidate) return;
    found = { photo: found.photo, results: { ...found.results, selected: registrationId } };
    showSearch(found.results);
    updateRecord(true);
    compare(found.photo, candidate.bundle.reference);
  }

  /** Loads the chosen candidate as if its downloaded bundle had been imported. */
  async function importCandidate(): Promise<void> {
    const selected = found && find(found.results, found.results.selected);
    if (!selected) return;
    const bytes = new TextEncoder().encode(selected.bundleText);
    // The previous import is replaced, so it is never shown or checked on the way.
    imported = null;
    setSource("bundle");
    await selectBundle({ name: "candidate.json", size: bytes.length, arrayBuffer: async () => bytes.buffer });
  }

  function compare(photo: QueryPhoto, verified: VerifiedReference): void {
    const inspected = inspectRegions({
      query: photo.fingerprints,
      reference: verified,
      policy: APP_POLICY,
    });
    if (!inspected.ok) return showQuery({ status: "error", message: inspected.error.message });
    showQuery({ status: "compared", result: inspected.value, image: photo.image });
  }

  return { setSource, selectBundle, selectPhoto, selectCandidate, importCandidate };
}

const find = ({ candidates }: SearchState, registrationId: Sha256Hex | null) =>
  candidates.find(({ bundle }) => bundle.reference.manifest.registrationId === registrationId);

const describe = (error: unknown) =>
  error instanceof Error ? error.message : "The file could not be processed.";
