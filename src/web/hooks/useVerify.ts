import { useEffect, useRef, useState } from "react";
import type { VerifiedBundle } from "../index/bundle.ts";
import { inspectDisplayP3 } from "../flows/color-check.ts";
import { index, readPhoto, saveBundle } from "../services.ts";
import { createVerifyFlow } from "../flows/verify-flow.ts";
import type { BundleState, QueryState, SearchState, VerifySource } from "../flows/verify-flow.ts";
import type { ShownRecord } from "./useRecordTimestamp.ts";
import { useRegionView } from "./useRegionView.ts";

/** The Check screen's flow, with the region overlay that follows each comparison. */
export function useVerify() {
  const [source, setSource] = useState<VerifySource>("bundle");
  const [bundle, setBundle] = useState<BundleState | null>(null);
  const [query, setQuery] = useState<QueryState>({ status: "locked" });
  const [search, setSearch] = useState<SearchState | null>(null);
  const [record, setRecord] = useState<ShownRecord | null>(null);
  const [regions, regionView] = useRegionView();
  const [colorError, setColorError] = useState<string | null>(null);
  const showings = useRef(0);

  const [flow] = useState(() =>
    createVerifyFlow({
      readPhoto,
      showBundle: setBundle,
      showQuery: (state) => {
        setColorError(null);
        setQuery(state);
        if (state.status === "compared") regionView.load(state.result);
        else regionView.clear();
      },
      search: index ? index.search : null,
      showSource: (next) => {
        setSource(next);
        // An error about an import says nothing about the other source.
        setBundle((shown) => (shown?.status === "verified" ? shown : null));
      },
      showSearch: setSearch,
      showRecord: (shown: VerifiedBundle | null) =>
        setRecord(shown && { bundle: shown, showing: ++showings.current }),
    }),
  );

  useEffect(() => flow.start(), [flow]);

  const selected = search?.candidates.find(
    ({ bundle: candidate }) => candidate.reference.manifest.registrationId === search.selected,
  );

  const checkingP3 = query.status === "compared" && regions.inspection !== query.result;
  function toggleColorCheck() {
    if (query.status !== "compared" || !query.canCheckP3 || !record) return;
    if (checkingP3) return regionView.load(query.result);
    const result = inspectDisplayP3(query.image, record.bundle.reference);
    if (result.ok) {
      setColorError(null);
      regionView.load(result.value);
    } else setColorError(result.error.message);
  }

  return {
    checkingP3,
    toggleColorCheck,
    colorError,
    source,
    bundle,
    query,
    search,
    record,
    regions,
    regionView,
    setSource: flow.setSource,
    selectBundle: (file: File) => void flow.selectBundle(file),
    selectPhoto: (file: File) => void flow.selectPhoto(file),
    searchAgain: () => void flow.searchCurrent(),
    expandSearch: () => void flow.searchCurrent("expanded"),
    selectCandidate: flow.selectCandidate,
    importCandidate: () => void flow.importCandidate(),
    downloadCandidate: () => {
      if (selected) saveBundle(selected.bundleText, selected.bundle.reference.manifest.registrationId);
    },
  };
}
