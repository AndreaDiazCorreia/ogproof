import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DecodedImage } from "#engine";
import { SEARCH_MAX_HAMMING } from "../../config/app-config.ts";
import { useFocusOnActivate } from "../../hooks/useFocus.ts";
import { useRecordTimestamp } from "../../hooks/useRecordTimestamp.ts";
import { useVerify } from "../../hooks/useVerify.ts";
import { describeCandidate, describeSearch } from "../../views/index-view.ts";
import { index } from "../../services.ts";
import { describeEmptyStage, describeQueryStatus } from "../../views/stage-view.ts";
import type { QueryState } from "../../flows/verify-flow.ts";
import { ScreenHead } from "../layout/ScreenHead.tsx";
import { Workspace } from "../layout/Workspace.tsx";
import { objectKey } from "../object-key.ts";
import { EmptyStage } from "../ui/EmptyStage.tsx";
import { BUNDLE_TYPES, FileInput, PHOTO_TYPES } from "../ui/FileInput.tsx";
import { PhotoStage } from "../ui/PhotoStage.tsx";
import { Status } from "../ui/Status.tsx";
import { Alerts } from "./Alerts.tsx";
import { RecordDetails } from "./RecordDetails.tsx";
import { ReferenceBox } from "./ReferenceBox.tsx";
import { RegionGrid } from "./RegionGrid.tsx";
import type { RegionGridHandle } from "./RegionGrid.tsx";
import { ResultPanel } from "./ResultPanel.tsx";
import { SearchResults } from "./SearchResults.tsx";
import { SelectedReference } from "./SelectedReference.tsx";
import { Verdict } from "./Verdict.tsx";

const canSearch = index !== null;

export function VerifyScreen({ active }: { readonly active: boolean }) {
  const verify = useVerify();
  const { source, bundle, query, search, record, regions, regionView } = verify;
  const timestamp = useRecordTimestamp(record);

  const title = useRef<HTMLHeadingElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const grid = useRef<RegionGridHandle>(null);
  const bundlePicker = useRef<HTMLInputElement>(null);
  const photoPicker = useRef<HTMLInputElement>(null);
  const referenceBox = useRef<HTMLDetailsElement>(null);
  const referenceSummary = useRef<HTMLElement>(null);
  useFocusOnActivate(active, title);

  /** Messages tied to what they describe, so a new query or photo clears them. */
  const [dropNotice, setDropNotice] = useState<{ query: QueryState; message: string } | null>(null);
  const [paintError, setPaintError] = useState<{ image: DecodedImage; message: string } | null>(null);
  const [folded, setFolded] = useState(false);
  const [referenceOpen, setReferenceOpen] = useState(true);
  const [recordOpen, setRecordOpen] = useState(false);

  const image = query.image ?? null;
  const locked = query.status === "locked";
  const shownImage = paintError?.image === image ? null : image;
  const timestampFailed = timestamp?.state === "error";
  const timestampFailedRef = useRef(timestampFailed);

  useLayoutEffect(() => {
    timestampFailedRef.current = timestampFailed;
  }, [timestampFailed]);

  useLayoutEffect(() => {
    const compared = query.status === "compared";
    const fold = compared && !timestampFailedRef.current;
    setFolded(fold);
    setReferenceOpen(!fold);
    // The view controls are at the top of the rail, wherever it was scrolled to.
    if (compared && rail.current) rail.current.scrollTop = 0;
  }, [query]);

  useLayoutEffect(() => {
    // Focus must not be left inside the part that closes.
    if (folded && referenceBox.current?.contains(document.activeElement)) {
      referenceSummary.current?.focus({ preventScroll: true });
    }
  }, [folded]);

  useEffect(() => setRecordOpen(false), [record]);

  useEffect(() => {
    // A timestamp problem must not stay folded away.
    if (!timestampFailed) return;
    setReferenceOpen(true);
    setRecordOpen(true);
  }, [timestampFailed, timestamp]);

  const closeInspector = useCallback(() => {
    const { selected } = regions;
    if (selected === null) return;
    regionView.close();
    grid.current?.focus(selected);
  }, [regions, regionView]);

  const reportPaintError = useCallback(
    (message: string) => {
      if (image) setPaintError({ image, message });
    },
    [image],
  );

  const dropFile = (file: File) => {
    if (file.type === "application/json" || file.name.toLowerCase().endsWith(".json")) {
      verify.setSource("bundle");
      verify.selectBundle(file);
    } else if (locked) {
      setDropNotice({ query, message: "Import a reference bundle before choosing a photo." });
    } else {
      verify.selectPhoto(file);
    }
  };

  const found = search?.candidates.length ?? 0;
  const status =
    paintError && paintError.image === image
      ? ({ tone: "error", message: paintError.message } as const)
      : dropNotice?.query === query
        ? ({ tone: "error", message: dropNotice.message } as const)
        : describeQueryStatus(query, found);
  const bundleStatus =
    bundle?.status === "working"
      ? ({ tone: "working", message: "Verifying the bundle..." } as const)
      : bundle?.status === "error"
        ? ({ tone: "error", message: `Bundle rejected. ${bundle.message}` } as const)
        : ({ tone: "idle", message: "" } as const);
  const empty = describeEmptyStage(query.status, source, { canSearch });
  const alerts = [
    ...(search ? describeSearch(search, SEARCH_MAX_HAMMING).warnings : []),
    ...(timestampFailed ? ["Reference timestamp error. See Reference details."] : []),
  ];
  const recordName = (() => {
    if (!record) return "";
    const position = search?.candidates.findIndex(({ bundle: candidate }) => candidate === record.bundle) ?? -1;
    const chosen = search?.candidates[position];
    const name = chosen ? describeCandidate(chosen, position).name : "Imported bundle";
    return `${name} · ${record.bundle.reference.manifest.registrationId.slice(0, 12)}`;
  })();
  const inspection = regions.inspection;

  return (
    <section id="screen-verify" aria-labelledby="verify-title" hidden={!active}>
      <ScreenHead titleRef={title} titleId="verify-title" eyebrow="Photo integrity / verification" action="Check">
        See where a photo differs from its registered reference.{" "}
        <span>Thresholds calibrated on the team's test photos.</span>
      </ScreenHead>

      <Workspace
        bar={
          <>
            <Status id="bundle-status" tone={bundleStatus.tone} message={bundleStatus.message} />
            <Status id="query-status" tone={status.tone} message={status.message} />
            <div aria-live="polite">{inspection && <Verdict inspection={inspection} mode={regions.mode} />}</div>
          </>
        }
        stage={
          <PhotoStage
            id="verify-stage"
            image={shownImage}
            label="Photo being checked"
            onFile={dropFile}
            onPaintError={reportPaintError}
            empty={
              <EmptyStage
                title={empty.title}
                message={empty.message}
                formats={empty.formats}
                focusFallback={title}
                action={
                  empty.action && {
                    label: empty.actionLabel,
                    onClick: () => (empty.action === "bundle" ? bundlePicker : photoPicker).current?.click(),
                  }
                }
              />
            }
          >
            <RegionGrid key={inspection ? objectKey(inspection) : 0} ref={grid} state={regions} onSelect={regionView.select} />
          </PhotoStage>
        }
        railId="verify-rail"
        railRef={rail}
        rail={
          <>
            <Alerts alerts={alerts} />
            {inspection && (
              <ResultPanel
                key={objectKey(inspection)}
                inspection={inspection}
                state={regions}
                view={regionView}
                active={active}
                onCloseInspector={closeInspector}
              />
            )}
            {record && <SelectedReference name={recordName} timestamp={timestamp} />}
            <ReferenceBox
              ref={referenceBox}
              summaryRef={referenceSummary}
              folded={folded}
              summary={found > 1 ? `Change reference (${found} found) and details` : "Reference details and source"}
              open={referenceOpen}
              onToggle={setReferenceOpen}
              source={source}
              canSearch={canSearch}
              onSource={verify.setSource}
            >
              {source === "bundle" && !(locked && !image) && (
                <div id="bundle-card">
                  <button
                    id="bundle-choose"
                    className={locked ? "wide primary" : "wide"}
                    type="button"
                    onClick={() => bundlePicker.current?.click()}
                  >
                    {bundle?.status === "verified" ? "Replace the bundle" : "Import a bundle"}
                  </button>
                </div>
              )}
              {search && (
                <SearchResults
                  search={search}
                  onSelect={verify.selectCandidate}
                  onDownload={verify.downloadCandidate}
                  onImport={verify.importCandidate}
                />
              )}
              {image && source === "search" && (query.status === "search-ready" || query.status === "error") && (
                <button id="search-again" className="wide primary" type="button" onClick={verify.searchAgain}>
                  Search the index with this photo
                </button>
              )}
              {record && (
                <RecordDetails
                  record={record.bundle}
                  timestampNote={timestamp?.note ?? ""}
                  open={recordOpen}
                  onToggle={setRecordOpen}
                />
              )}
            </ReferenceBox>
            {image && (
              <button
                id="photo-replace"
                className="wide"
                type="button"
                disabled={locked}
                onClick={() => photoPicker.current?.click()}
              >
                Choose another photo
              </button>
            )}
            <FileInput ref={bundlePicker} id="verify-bundle" accept={BUNDLE_TYPES} onPick={verify.selectBundle} />
            <FileInput ref={photoPicker} id="verify-photo" accept={PHOTO_TYPES} disabled={locked} onPick={verify.selectPhoto} />
          </>
        }
      />
    </section>
  );
}
