// Verify screen logic, without the DOM. A photo is only compared with a verified
// reference: an imported bundle, or a search candidate. A standard search selects a
// candidate by itself only when exactly one passed the local checks; with more,
// the user chooses. Either way regions are inspected at any global distance.
import type { FingerprintSet, Result, Sha256Hex, VerifiedReference } from "#contract";
import { inspectRegions } from "#engine";
import type { DecodedImage, RegionalInspection } from "#engine";
import { APP_POLICY, EXPANDED_SEARCH_MAX_HAMMING, SEARCH_MAX_HAMMING, type SearchCutoff } from "../config/app-config.ts";
import { MAX_BUNDLE_BYTES, verifyBundle } from "../index/bundle.ts";
import type { VerifiedBundle } from "../index/bundle.ts";
import type { IndexClient } from "../index/index-client.ts";
import type { PickedFile } from "./register-flow.ts";
import { checkCandidates, searchQueryFor } from "../index/search.ts";
import type { CheckedCandidates } from "../index/search.ts";

export interface QueryPhoto {
  /** Upright pixels for display. Kept until another photo is chosen. */
  readonly image: DecodedImage;
  readonly fingerprints: FingerprintSet;
  readonly jpegWithoutIcc?: boolean;
}

export type VerifySource = "bundle" | "search";

export type BundleState =
  | { readonly status: "working" }
  | { readonly status: "verified"; readonly bundle: VerifiedBundle }
  | { readonly status: "error"; readonly message: string };

export interface SearchState extends CheckedCandidates {
  readonly cutoff: SearchCutoff;
  readonly truncated: boolean;
  readonly selected: Sha256Hex | null;
}

/** Where the screen stands without a comparison. */
type Uncompared =
  /** No verified reference, so no photo can be chosen. */
  | { readonly status: "locked" }
  | { readonly status: "ready" }
  | { readonly status: "search-ready" }
  | { readonly status: "working" }
  | { readonly status: "searching" }
  | { readonly status: "searched" }
  | { readonly status: "error"; readonly message: string };

export type QueryState =
  /** image is the photo already read, so it stays on screen without a comparison. */
  | (Uncompared & { readonly image?: DecodedImage })
  | {
      readonly status: "compared";
      readonly result: RegionalInspection;
      readonly image: DecodedImage;
      readonly canCheckP3: boolean;
    };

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

/** Starts on the index search when there is a server, otherwise on bundle import. */
export function createVerifyFlow(ports: VerifyPorts) {
  const { readPhoto, showBundle, showQuery, search, showSource, showSearch, showRecord } = ports;
  let latestBundle = 0;
  let latestQuery = 0;
  let source: VerifySource = search ? "search" : "bundle";
  let imported: VerifiedBundle | null = null;
  /** The photo on screen; null while none has been read. */
  let photo: QueryPhoto | null = null;
  let results: SearchState | null = null;
  let shownRecord: VerifiedBundle | null = null;

  /** Shows the starting state. Nothing is read or sent. */
  function start(): void {
    showSource(source);
    showSearch(null);
    rest();
  }

  function report(state: Uncompared): void {
    showQuery(photo ? { ...state, image: photo.image } : state);
  }

  /** What the screen shows when nothing is in progress. */
  function rest(): void {
    if (source === "search") return report({ status: "search-ready" });
    if (!imported) return report({ status: "locked" });
    if (photo) return compare(photo, imported.reference);
    report({ status: "ready" });
  }

  /** Choosing the same candidate again shows it again, which retries its timestamp check. */
  function updateRecord(force = false): void {
    const record = source === "bundle" ? imported : (results && find(results, results.selected)?.bundle) ?? null;
    if (record === shownRecord && !force) return;
    shownRecord = record;
    showRecord(record);
  }

  /** Invalidates any request in progress and everything found by an earlier one. */
  function discardSearch(): number {
    results = null;
    showSearch(null);
    updateRecord();
    return ++latestQuery;
  }

  function setSource(next: VerifySource): void {
    if (next === source || (next === "search" && !search)) return;
    source = next;
    discardSearch();
    showSource(source);
    rest();
  }

  async function selectBundle(file: PickedFile): Promise<void> {
    if (source !== "bundle") return;
    const selection = ++latestBundle;
    imported = null;
    discardSearch();
    report({ status: "locked" });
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
      if (source === "bundle") rest();
    } catch (error) {
      if (selection === latestBundle) showBundle({ status: "error", message: describe(error) });
    }
  }

  async function selectPhoto(file: PickedFile): Promise<void> {
    const verified = source === "bundle" ? imported?.reference : undefined;
    if (source === "bundle" && !verified) return;
    const selection = verified ? ++latestQuery : discardSearch();
    photo = null;
    report({ status: verified ? "working" : "searching" });
    try {
      const read = await readPhoto(new Uint8Array(await file.arrayBuffer()));
      if (selection !== latestQuery) return;
      if (!read.ok) return report({ status: "error", message: read.error.message });
      photo = read.value;
      if (verified) return compare(photo, verified);
      // The photo is on screen while the index is asked.
      report({ status: "searching" });
      await findReferences(photo, selection);
    } catch (error) {
      if (selection === latestQuery) report({ status: "error", message: describe(error) });
    }
  }

  /** Searches with the photo already on screen, only on request. */
  async function searchCurrent(mode: "standard" | "expanded" = "standard"): Promise<void> {
    if (source !== "search" || !photo) return;
    if (mode === "expanded" && (results?.cutoff !== SEARCH_MAX_HAMMING || results.candidates.length > 0)) return;
    const selection = discardSearch();
    report({ status: "searching" });
    try {
      await findReferences(photo, selection, mode === "expanded" ? EXPANDED_SEARCH_MAX_HAMMING : SEARCH_MAX_HAMMING);
    } catch (error) {
      if (selection === latestQuery) report({ status: "error", message: describe(error) });
    }
  }

  async function findReferences(query: QueryPhoto, selection: number, cutoff: SearchCutoff = SEARCH_MAX_HAMMING): Promise<void> {
    if (!search) return;
    const response = await search(searchQueryFor(query.fingerprints, cutoff));
    if (selection !== latestQuery) return;
    if (!response.ok) {
      const message = `Search failed, so there is no result either way. ${response.error.message}`;
      return report({ status: "error", message });
    }
    const checked = await checkCandidates(response.value.candidates, query.fingerprints, cutoff);
    if (selection !== latestQuery) return;
    results = { ...checked, cutoff, truncated: response.value.truncated, selected: null };
    // Counted after the local checks, never from what the server returned.
    const [only, ...others] = checked.candidates;
    if (cutoff === SEARCH_MAX_HAMMING && only && others.length === 0) {
      return selectCandidate(only.bundle.reference.manifest.registrationId);
    }
    showSearch(results);
    report({ status: "searched" });
  }

  /** Compares the photo already read with the chosen candidate. */
  function selectCandidate(registrationId: Sha256Hex): void {
    if (!results || !photo) return;
    const candidate = find(results, registrationId);
    if (!candidate) return;
    results = { ...results, selected: registrationId };
    showSearch(results);
    updateRecord(true);
    compare(photo, candidate.bundle.reference);
  }

  /** Loads the chosen candidate as if its downloaded bundle had been imported. */
  async function importCandidate(): Promise<void> {
    const selected = results && find(results, results.selected);
    if (!selected) return;
    const bytes = new TextEncoder().encode(selected.bundleText);
    // The previous import is replaced, so it is never shown or checked on the way.
    imported = null;
    setSource("bundle");
    await selectBundle({ name: "candidate.json", size: bytes.length, arrayBuffer: async () => bytes.buffer });
  }

  function compare(query: QueryPhoto, verified: VerifiedReference): void {
    const inspected = inspectRegions({
      query: query.fingerprints,
      reference: verified,
      policy: APP_POLICY,
    });
    if (!inspected.ok) return report({ status: "error", message: inspected.error.message });
    showQuery({
      status: "compared",
      result: inspected.value,
      image: query.image,
      canCheckP3: !!query.jpegWithoutIcc && inspected.value.regions.some((r) => r.exceeds.meanColor || r.exceeds.stdColor),
    });
  }

  return { start, setSource, selectBundle, selectPhoto, searchCurrent, selectCandidate, importCandidate };
}

const find = ({ candidates }: SearchState, registrationId: Sha256Hex | null) =>
  candidates.find(({ bundle }) => bundle.reference.manifest.registrationId === registrationId);

const describe = (error: unknown) =>
  error instanceof Error ? error.message : "The file could not be processed.";
