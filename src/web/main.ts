// The ogproof web app: Register and Verify screens. Everything runs in this browser.
import type { Manifest, RegistrationReceipt, Result, VerifiedTimestamp } from "#contract";
import { fingerprintImage } from "#engine";
import { createTimestampVerifier } from "#registry";
import type { DecodedImage, RegionalInspection, RegionMeasurement } from "#engine";
import { APP_POLICY, APP_PROFILE } from "./app-config.ts";
import { createBlockHeaderLookup } from "./block-source.ts";
import { serializeBundle } from "./bundle.ts";
import type { VerifiedBundle } from "./bundle.ts";
import { bindHold } from "./hold-button.ts";
import { computeFingerprint, decodeImage } from "./image-decoder.ts";
import { createIndexClient } from "./index-client.ts";
import { describePublication, describeRecordTimestamp, describeSearch, OFFLINE_NOTE } from "./index-view.ts";
import type { RecordTimestampState, RecordTimestampView } from "./index-view.ts";
import { createKeyLoader, keyFingerprint } from "./key-store.ts";
import { openPendingStore } from "./pending-store.ts";
import { createPublishQueue } from "./publish-queue.ts";
import type { PendingItem, QueueState } from "./publish-queue.ts";
import { createRegisterFlow, NOT_PUBLISHED } from "./register-flow.ts";
import type { Publication, RegisterState } from "./register-flow.ts";
import {
  createRegionView,
  describeGlobal,
  describeRegion,
  hatchApplies,
  modeCounts,
  moveInGrid,
  overlayFor,
  regionReadings,
  regionVerdict,
  shadeColor,
  summarizeResult,
  VIEW_MODES,
} from "./region-view.ts";
import type { Reading, RegionViewState } from "./region-view.ts";
import type { Candidate } from "./search.ts";
import { createVerifyFlow } from "./verify-flow.ts";
import type { BundleState, QueryState, SearchState, VerifySource } from "./verify-flow.ts";

const MAX_DISPLAY_SIDE = 1600;
const SCREENS = ["verify", "register"] as const;

function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`Missing element: ${id}`);
  return found;
}

const byId = (id: string) => element(id, HTMLElement);
const registerPhoto = element("register-photo", HTMLInputElement);
const bundlePicker = element("verify-bundle", HTMLInputElement);
const queryPicker = element("verify-photo", HTMLInputElement);
const canvas = element("query-canvas", HTMLCanvasElement);
const regionLayer = element("regions", HTMLDivElement);
const opacityRange = element("overlay-opacity", HTMLInputElement);
const overlayShown = element("overlay-shown", HTMLInputElement);
const holdButton = element("overlay-hold", HTMLButtonElement);
const hatchToggle = element("show-unassessable", HTMLInputElement);
const viewOptions = element("view-options", HTMLDetailsElement);
const setup = element("setup", HTMLDetailsElement);
/** The timestamp state on screen, named on the closed setup when it is an error. */
let recordTimestampState: RecordTimestampState | null = null;

const regionView = createRegionView(showRegions);
/** One button per region of the inspection on screen, in row-major order. */
let cells: HTMLButtonElement[] = [];
/** What was last drawn, so overlay controls do not redraw or re-announce the regions. */
let drawn: RegionViewState | null = null;

const loadKey = createKeyLoader(browserStorage());

// The standalone build blocks all network access and says so in its head.
const standalone = document.querySelector('meta[name="ogproof-build"][content="standalone"]') !== null;
const index = standalone ? null : createIndexClient({ fetch: (url, init) => fetch(url, init) });
const verifyTimestamp = standalone
  ? null
  : createTimestampVerifier(createBlockHeaderLookup({ fetch: (url, init) => fetch(url, init) }));
/** The search on screen, for the actions on its selected candidate. */
let shownSearch: SearchState | null = null;
/** Only the latest timestamp check may paint the record detail. */
let latestRecordCheck = 0;

const register = createRegisterFlow({
  fingerprint: async (bytes) => {
    await paintStatus();
    return computeFingerprint({ image: { bytes }, profile: APP_PROFILE });
  },
  loadKey,
  now: () => new Date(),
  show: showRegistration,
  submit: index ? publishThroughQueue : null,
  showPublication,
});

const RETRY_INTERVAL_MS = 60_000;
const ONLINE_SETTLE_MS = 2_000;
/** Registrations are saved before they are sent, so a failed or interrupted one is retried. */
const queue = index
  ? openPendingStore(browserStorage()).then(async (store) => {
      const created = createPublishQueue({
        store,
        submit: index.register,
        now: () => new Date(),
        show: showPending,
        acknowledged: (receipt) => register.acknowledge(receipt),
      });
      await created.load();
      void created.retryAll();
      // The online event can fire before requests go through, so the retry waits a moment.
      globalThis.addEventListener("online", () => setTimeout(() => void created.retryAll(), ONLINE_SETTLE_MS));
      setInterval(() => void created.retryAll(), RETRY_INTERVAL_MS);
      return created;
    })
  : null;

const verify = createVerifyFlow({
  readPhoto: async (bytes) => {
    await paintStatus();
    const decoded = await decodeImage({ bytes });
    if (!decoded.ok) return decoded;
    const { image } = decoded.value;
    const fingerprints = fingerprintImage({ image, profile: APP_PROFILE });
    if (!fingerprints.ok) return fingerprints;
    return { ok: true, value: { image, fingerprints: fingerprints.value } };
  },
  showBundle,
  showQuery,
  search: index ? index.search : null,
  showSource,
  showSearch,
  showRecord,
});

for (const screen of SCREENS) {
  byId(`tab-${screen}`).addEventListener("click", () => {
    for (const other of SCREENS) {
      byId(`screen-${other}`).hidden = other !== screen;
      byId(`tab-${other}`).setAttribute("aria-current", other === screen ? "page" : "false");
    }
  });
}
onPick(registerPhoto, register.select);
onPick(bundlePicker, verify.selectBundle);
onPick(queryPicker, verify.selectPhoto);
byId("download").addEventListener("click", download);
byId("publish").addEventListener("click", () => void register.publish());
byId("pending-send").addEventListener("click", () => void queue?.then((pending) => pending.retryAll()));
byId("source-bundle").addEventListener("click", () => verify.setSource("bundle"));
byId("source-search").addEventListener("click", () => verify.setSource("search"));
byId("candidate-download").addEventListener("click", downloadCandidate);
byId("candidate-import").addEventListener("click", () => void verify.importCandidate());
for (const mode of VIEW_MODES) {
  byId(`view-${mode}`).addEventListener("click", () => regionView.setMode(mode));
}
opacityRange.addEventListener("input", () => regionView.setOpacity(opacityRange.valueAsNumber));
overlayShown.addEventListener("change", () => regionView.setShown(overlayShown.checked));
bindHold(holdButton, window, regionView.hold, regionView.release);
hatchToggle.addEventListener("change", () => regionView.setHatch(hatchToggle.checked));
byId("inspector-close").addEventListener("click", closeInspector);
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || byId("screen-verify").hidden) return;
  if (!viewOptions.open) return closeInspector();
  viewOptions.open = false;
  viewOptions.querySelector("summary")?.focus();
});
document.addEventListener("pointerdown", ({ target }) => {
  if (target instanceof Node && !viewOptions.contains(target)) viewOptions.open = false;
});
if (!index) {
  element("source-search", HTMLButtonElement).disabled = true;
  byId("source-note").textContent = OFFLINE_NOTE;
  byId("source-note").hidden = false;
}
showPublication(NOT_PUBLISHED);
void showKey();

function onPick(input: HTMLInputElement, handle: (file: File) => Promise<void>): void {
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    // Release the selection at once, so the same file can be chosen again.
    input.value = "";
    if (file) void handle(file);
  });
}

async function showKey(): Promise<void> {
  // A lasting key needs no attention. Losing one, or having none, stays visible.
  const show = (mode: string, title: string, warning: string, note: string, fingerprint: string) => {
    byId("key-panel").dataset["mode"] = mode;
    byId("key-title").textContent = title;
    byId("key-warning").textContent = warning;
    byId("key-warning").hidden = !warning;
    byId("key-note").textContent = note;
    byId("key-id").textContent = fingerprint;
  };
  try {
    const { mode, fingerprint } = await loadKey();
    if (mode === "session") {
      const warning =
        "Browser storage is unavailable. This key will not survive: it is lost when you close or reload this page. Bundles you download still verify.";
      show(mode, "Session-only signing key", warning, "", fingerprint);
    } else {
      const note =
        "It is reused after a reload. This app does not offer key export. Clearing this site's data deletes it for good. Downloaded bundles still verify.";
      show(mode, "Signing key saved in this browser", "", note, fingerprint);
    }
  } catch (error) {
    console.error(error);
    const reason = error instanceof Error ? error.message : "Unknown error.";
    show("error", "Signing key unavailable", `${reason} Choosing a photo tries again.`, "", "");
  }
}

function showRegistration(state: RegisterState): void {
  byId("registration").hidden = state.status !== "created";
  if (state.status !== "created") {
    for (const id of ["registration-id", "registration-key", "registration-time", "registration-file"]) {
      byId(id).textContent = "";
    }
    setStatus("register-status", state.status, state.message);
    // A retried key load may have changed the key panel.
    if (state.status === "error") void showKey();
    return;
  }
  const { manifest, key, fileName } = state.registration;
  byId("registration-id").textContent = manifest.registrationId;
  byId("registration-key").textContent =
    `${key.fingerprint}${key.mode === "session" ? " (session-only key)" : ""}`;
  byId("registration-time").textContent = manifest.payload.claimedAt ?? "Not declared";
  byId("registration-file").textContent = fileName;
  setStatus("register-status", "done", "Signed and verified on this device.");
  void showKey();
}

async function publishThroughQueue(manifest: Manifest): Promise<Result<RegistrationReceipt>> {
  const pending = await queue!;
  const current = register.current();
  const same = current?.manifest.registrationId === manifest.registrationId;
  return pending.send(manifest, same ? current.bundleText : serializeBundle({ manifest }), same ? current.fileName : "");
}

function showPending({ mode, items, sending, dropped, problem }: QueueState): void {
  byId("pending").hidden = items.length === 0 && dropped === 0 && problem === null;
  byId("pending-title").textContent = `Waiting to be published (${items.length})`;
  byId("pending-note").textContent =
    mode === "session"
      ? "Browser storage is unavailable, so this list is lost when the page closes. Download the bundles to keep them."
      : "Kept in this browser and sent again when the connection returns, every minute, or with Send now. Each attempt sends the manifest signed once: same registration ID, no new signature or time.";
  byId("pending-list").replaceChildren(...items.map(createPendingItem));
  element("pending-send", HTMLButtonElement).disabled = sending || items.length === 0;
  const notes = [
    sending ? "Sending..." : "",
    dropped > 0 ? `${dropped} saved ${dropped === 1 ? "entry no longer verifies and was" : "entries no longer verify and were"} removed.` : "",
    problem ? `The pending list could not be saved: ${problem}` : "",
  ].filter(Boolean);
  setStatus("pending-status", problem ? "error" : sending ? "working" : "idle", notes.join(" "));
}

function createPendingItem({ registrationId, label, queuedAt, outdated, error, acknowledged }: PendingItem): HTMLLIElement {
  const item = document.createElement("li");
  const summary = document.createElement("p");
  summary.textContent = `${label || "Registration"} · ${registrationId.slice(0, 12)} · saved ${queuedAt.slice(0, 16).replace("T", " ")} UTC`;
  const discard = document.createElement("button");
  discard.type = "button";
  discard.className = "secondary";
  discard.textContent = "Remove";
  discard.setAttribute("aria-label", `Remove ${registrationId.slice(0, 12)} from the pending list`);
  discard.addEventListener("click", () => void queue?.then((pending) => pending.discard(registrationId)));
  item.append(summary, discard);
  if (outdated) {
    const note = document.createElement("p");
    note.className = "error";
    note.textContent =
      "Signed with comparison settings this page no longer uses. The index still accepts it, but this page cannot compare against it.";
    item.append(note);
  }
  if (acknowledged) {
    const note = document.createElement("p");
    note.className = "error";
    note.textContent = "Acknowledged by the index. Removing it from this browser failed and is retried; it is not sent again.";
    item.append(note);
  }
  if (error) {
    const reason = document.createElement("p");
    reason.className = "error";
    reason.textContent = `Last attempt: ${error.message}`;
    item.append(reason);
  }
  return item;
}

function showPublication(publication: Publication): void {
  const view = describePublication(publication, index !== null);
  byId("registration-title").textContent = view.title;
  const button = element("publish", HTMLButtonElement);
  button.textContent = view.button;
  button.disabled = view.disabled;
  setStatus("publish-status", view.tone, view.message);
  byId("receipt").hidden = !view.receipt;
  showTerms("receipt", view.receipt ?? []);
}

function download(): void {
  const registration = register.current();
  if (registration) saveBundle(registration.bundleText, registration.manifest.registrationId);
}

function downloadCandidate(): void {
  const selected = shownSearch?.candidates.find(
    ({ bundle }) => bundle.reference.manifest.registrationId === shownSearch?.selected,
  );
  if (selected) saveBundle(selected.bundleText, selected.bundle.reference.manifest.registrationId);
}

function saveBundle(text: string, registrationId: string): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  link.download = `ogproof-bundle-${registrationId.slice(0, 12)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function showTerms(id: string, rows: readonly (readonly [label: string, value: string])[]): void {
  byId(id).replaceChildren(...termNodes(rows));
}

function termNodes(rows: readonly (readonly [label: string, value: string])[]): HTMLElement[] {
  return rows.flatMap(([label, value]) => {
    const term = document.createElement("dt");
    term.textContent = label;
    const detail = document.createElement("dd");
    detail.textContent = value;
    return [term, detail];
  });
}

function showSource(source: VerifySource): void {
  for (const each of ["bundle", "search"] as const) {
    byId(`source-${each}`).setAttribute("aria-pressed", String(each === source));
  }
  byId("bundle-card").hidden = source !== "bundle";
  // Only reached with a server: without one the source cannot change.
  byId("source-note").hidden = source !== "search";
  byId("query-title").textContent = source === "bundle" ? "Photo to check" : "Photo to search for";
}

function showSearch(state: SearchState | null): void {
  const list = byId("candidates");
  // Buttons are kept across selections, so keyboard focus stays where it was.
  if (state?.candidates !== shownSearch?.candidates) {
    list.replaceChildren(...(state?.candidates.map(createCandidate) ?? []));
  }
  shownSearch = state;
  byId("search").hidden = !state;
  byId("candidate-actions").hidden = !state?.selected;
  const summary = state && describeSearch(state, APP_POLICY.globalMaxHamming);
  byId("search-headline").textContent = summary?.headline ?? "";
  byId("search-notes").replaceChildren(
    ...(summary?.notes ?? []).map((note) => {
      const paragraph = document.createElement("p");
      paragraph.textContent = note;
      return paragraph;
    }),
  );
  for (const button of list.querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset["id"] === state?.selected));
  }
}

function createCandidate({ bundle, globalDistance }: Candidate): HTMLLIElement {
  const { registrationId, payload } = bundle.reference.manifest;
  const item = document.createElement("li");
  const summary = document.createElement("p");
  summary.id = `candidate-${registrationId}`;
  summary.textContent = `Reference ${registrationId.slice(0, 12)}: ${globalDistance} of 64 bits global distance, integrity verified`;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "secondary";
  button.dataset["id"] = registrationId;
  button.textContent = "Compare";
  button.setAttribute("aria-describedby", summary.id);
  button.addEventListener("click", () => verify.selectCandidate(registrationId));

  const details = document.createElement("details");
  // A timestamp problem must not stay folded away.
  details.open = bundle.timestamp.status === "error";
  const toggle = document.createElement("summary");
  toggle.textContent = "Technical info";
  const terms = document.createElement("dl");
  terms.append(
    ...termNodes([
      ["Registration ID", registrationId],
      ["Global distance (computed here)", `${globalDistance} of 64 bits`],
      ["Manifest integrity", "Verified on this device"],
      ["Public key fingerprint (SHA-256)", keyFingerprint(payload.publicKey)],
      ["Device-declared time (signed, not a trusted timestamp)", payload.claimedAt ?? "Not declared"],
    ]),
  );
  details.append(toggle, terms);
  item.append(summary, button, details);
  return item;
}

/** Each showing checks the timestamp again, so a failed or pending check can be retried. */
function showRecord(record: VerifiedBundle | null): void {
  const check = ++latestRecordCheck;
  byId("record").hidden = !record;
  if (!record) {
    recordTimestampState = null;
    return;
  }
  const { registrationId, payload } = record.reference.manifest;
  byId("record-id").textContent = registrationId;
  byId("record-signature").textContent =
    "Valid. The ML-DSA-44 signature, Merkle root and registration ID were checked on this device.";
  byId("record-key").textContent = keyFingerprint(payload.publicKey);
  byId("record-time").textContent = payload.claimedAt ?? "Not declared";
  void showRecordTimestamp(record, check);
}

async function showRecordTimestamp(record: VerifiedBundle, check: number): Promise<void> {
  const options = { hasTimestampProof: record.hasTimestampProof, standalone };
  const evidence = record.timestampEvidence;
  if (!evidence || !verifyTimestamp) return paintTimestamp(describeRecordTimestamp(record.timestamp, options));
  paintTimestamp(describeRecordTimestamp("checking", options));
  let checked: VerifiedTimestamp;
  try {
    checked = await verifyTimestamp({ evidence, expectedDigest: record.reference.manifest.registrationId });
  } catch (error) {
    checked = { status: "error", message: error instanceof Error ? error.message : "Timestamp check failed." };
  }
  if (check === latestRecordCheck) paintTimestamp(describeRecordTimestamp(checked, options));
}

function paintTimestamp({ state, label, note }: RecordTimestampView): void {
  const badge = byId("record-timestamp");
  badge.dataset["state"] = state;
  badge.textContent = label;
  byId("record-timestamp-note").textContent = note;
  recordTimestampState = state;
  // A check can end after the comparison closed the setup.
  if (!setup.open) labelClosedSetup();
}

function showBundle(state: BundleState): void {
  byId("reference").hidden = state.status !== "verified";
  if (state.status === "error") openSetup();
  if (state.status === "working") return setStatus("bundle-status", "working", "Verifying the bundle...");
  if (state.status === "error") {
    return setStatus("bundle-status", "error", `Bundle rejected. ${state.message}`);
  }
  const { registrationId, payload } = state.bundle.reference.manifest;
  byId("reference-id").textContent = registrationId;
  byId("reference-key").textContent = keyFingerprint(payload.publicKey);
  byId("reference-time").textContent = payload.claimedAt ?? "Not declared";
  // A timestamp problem must not stay folded away.
  element("reference-details", HTMLDetailsElement).open = state.bundle.timestamp.status === "error";
  setStatus("bundle-status", "done", "Manifest integrity verified on this device.");
}

function showQuery(state: QueryState): void {
  clearResult();
  // Without a comparison on screen, the setup and its messages are what matter.
  if (state.status !== "compared") openSetup();
  queryPicker.disabled = state.status === "locked";
  switch (state.status) {
    case "locked":
      return setStatus("query-status", "idle", "Verify a bundle first.");
    case "ready":
      return setStatus("query-status", "idle", "Choose the copy to check.");
    case "search-ready":
      return setStatus("query-status", "idle", "Choose a photo to search for.");
    case "working":
      return setStatus("query-status", "working", "Fingerprinting and comparing on this device...");
    case "searching":
      return setStatus("query-status", "working", "Fingerprinting on this device and searching the index...");
    case "searched":
      return setStatus("query-status", "done", "Search finished. Candidates were checked on this device.");
    case "error":
      return setStatus("query-status", "error", state.message);
    case "compared":
      try {
        paint(state.image);
      } catch (error) {
        clearResult();
        openSetup();
        return setStatus("query-status", "error", error instanceof Error ? error.message : "Display failed.");
      }
      render(state.result);
      setStatus("query-status", "done", "Compared on this device.");
      return closeSetup();
  }
}

function openSetup(): void {
  setup.open = true;
  labelSetup("Photo and reference", []);
}

/** Makes room for the photo. Problems hidden inside are named on the closed section. */
function closeSetup(): void {
  labelClosedSetup();
  // Focus must not be left on a control that is about to disappear.
  const hadFocus = setup.contains(document.activeElement);
  setup.open = false;
  if (hadFocus) byId("setup-summary").focus({ preventScroll: true });
}

function labelClosedSetup(): void {
  const alerts: string[] = [];
  if (recordTimestampState === "error") alerts.push("Reference timestamp error");
  if (shownSearch?.rejected.length) {
    alerts.push(`Records rejected by local checks: ${shownSearch.rejected.length}`);
  }
  labelSetup(shownSearch ? "Change photo or candidate" : "Change photo or reference", alerts);
}

function labelSetup(label: string, alerts: readonly string[]): void {
  byId("setup-summary").textContent = [label, ...alerts].join(". ");
  byId("setup-summary").dataset["alert"] = String(alerts.length > 0);
}

function clearResult(): void {
  byId("frame").hidden = true;
  canvas.width = 0;
  canvas.height = 0;
  regionView.clear();
  byId("result").hidden = true;
}

/** Draws the upright copy, scaled down when large. Boxes are relative, so they still fit. */
function paint({ data, width, height }: DecodedImage): void {
  const full = document.createElement("canvas");
  full.width = width;
  full.height = height;
  const pixels = context(full).createImageData(width, height);
  pixels.data.set(data);
  context(full).putImageData(pixels, 0, 0);
  const scale = Math.min(1, MAX_DISPLAY_SIDE / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  context(canvas).drawImage(full, 0, 0, canvas.width, canvas.height);
  full.width = 0;
  full.height = 0;
  // The frame matches the canvas at every size, so percentage boxes line up.
  // The height leaves room for what is above, so the whole photo fits a desktop window.
  byId("frame").style.width =
    `min(100%, ${canvas.width}px, calc(max(20rem, 100vh - 15rem) * ${canvas.width / canvas.height}))`;
  byId("frame").hidden = false;
}

function context(target: HTMLCanvasElement): CanvasRenderingContext2D {
  const found = target.getContext("2d", { colorSpace: "srgb" });
  if (!found) throw new Error("This browser could not create a canvas of the image size.");
  return found;
}

function render(inspection: RegionalInspection): void {
  const summary = summarizeResult(inspection);
  byId("headline").textContent = summary.headline;
  byId("verdict-detail").textContent = summary.detail;
  byId("coverage").textContent = summary.coverage;
  byId("coverage-block").hidden = !summary.coverage;
  byId("explanation").textContent = summary.explanation;
  byId("count-note").textContent = summary.note;
  const global = describeGlobal(inspection);
  showTerms("global-values", global.rows);
  byId("global-note").textContent = global.note;

  const counts = modeCounts(inspection);
  for (const mode of VIEW_MODES) {
    const count = counts[mode];
    byId(`count-${mode}`).textContent = `· ${count ?? "n/a"}`;
    byId(`view-${mode}`).title =
      count === null ? "No region could be assessed" : `Regions flagged in this view: ${count}`;
  }
  // Equal fingerprints leave nothing to mark: the photo is shown as it is.
  byId("toolbar").hidden = inspection.fingerprintsEqual;
  byId("marks-note").hidden = inspection.fingerprintsEqual;
  viewOptions.open = false;
  element("region-details", HTMLDetailsElement).open = false;

  regionView.load(inspection);
  byId("result").dataset["tone"] = summary.tone;
  byId("result").hidden = false;
}

function showRegions(state: RegionViewState): void {
  const { inspection, mode, selected, opacity, hatch, shown, held } = state;
  for (const each of VIEW_MODES) byId(`view-${each}`).setAttribute("aria-pressed", String(each === mode));
  opacityRange.value = String(opacity);
  byId("overlay-opacity-value").textContent = `${opacity}%`;
  overlayShown.checked = shown;
  hatchToggle.checked = hatch;
  byId("hatch-option").hidden = !inspection || !hatchApplies(inspection, mode);
  holdButton.dataset["held"] = String(held);
  regionLayer.style.setProperty("--overlay-opacity", String(opacity / 100));
  regionLayer.classList.toggle("off", !shown || held);

  const previous = drawn;
  drawn = state;
  const replaced = inspection !== (previous?.inspection ?? null);
  const reselected = selected !== (previous?.selected ?? null);
  if (previous && !replaced && !reselected && mode === previous.mode && hatch === previous.hatch) return;
  if (replaced) {
    cells = inspection ? inspection.regions.map(createCell) : [];
    regionLayer.replaceChildren(...cells);
  }
  cells.forEach((cell, index) => {
    const region = inspection!.regions[index]!;
    const { fingerprintsEqual } = inspection!;
    const { strength, hatched, differs } = overlayFor(region, mode, { fingerprintsEqual, hatch });
    cell.style.setProperty("--shade", differs && strength !== null ? shadeColor(strength) : "transparent");
    cell.classList.toggle("differs", differs);
    cell.classList.toggle("no-structure", hatched);
    cell.setAttribute("aria-pressed", String(index === selected));
    const { phrase, limit } = regionVerdict(region, fingerprintsEqual);
    cell.setAttribute("aria-label", [`${regionName(region)}: ${phrase}`, limit].filter(Boolean).join(". "));
  });
  if (!previous || replaced || reselected) showInspector(inspection, selected);
}

/** Open only while a region is selected, so the photo otherwise has the whole width. */
function showInspector(inspection: RegionalInspection | null, selected: number | null): void {
  const region = selected === null ? undefined : inspection?.regions[selected];
  byId("inspector").hidden = !region;
  byId("stage-hint").hidden = !!region;
  byId("workspace").classList.toggle("inspecting", !!region);
  if (!inspection || !region) return;
  const { phrase, limit } = regionVerdict(region, inspection.fingerprintsEqual);
  byId("region-title").textContent = regionName(region);
  byId("region-phrase").textContent = phrase;
  byId("region-limit").textContent = limit;
  byId("region-readings").replaceChildren(...regionReadings(region, inspection).map(createReading));
  showTerms("region-values", describeRegion(region, inspection));
}

/** Focus returns to the region that was inspected. */
function closeInspector(): void {
  const selected = drawn?.selected ?? null;
  if (selected === null) return;
  regionView.close();
  const cell = cells[selected];
  if (!cell) return;
  setTabStop(cell);
  cell.focus();
}

/** The bar repeats the text on a linear scale, with a tick at the threshold. */
function createReading({ label, value, max, threshold, text, context }: Reading): HTMLDivElement {
  const reading = document.createElement("div");
  reading.className = "reading";
  const heading = document.createElement("h4");
  heading.textContent = label;
  const amount = document.createElement("p");
  amount.textContent = text;
  const limit = document.createElement("p");
  limit.className = "hint";
  limit.textContent = context;
  reading.append(heading, amount);
  if (value !== null) {
    const bar = document.createElement("div");
    bar.className = "bar";
    bar.setAttribute("role", "meter");
    bar.setAttribute("aria-label", `${label} measurement`);
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", String(max));
    bar.setAttribute("aria-valuenow", String(value));
    bar.setAttribute("aria-valuetext", `${text}. ${context}`);
    const fill = document.createElement("span");
    fill.style.width = `${(100 * value) / max}%`;
    bar.append(fill);
    if (threshold !== null) {
      const tick = document.createElement("i");
      tick.style.left = `${(100 * threshold) / max}%`;
      bar.append(tick);
    }
    reading.append(bar);
  }
  reading.append(limit);
  return reading;
}

function createCell({ index, box: { x, y, width, height } }: RegionMeasurement): HTMLButtonElement {
  const cell = document.createElement("button");
  cell.type = "button";
  cell.className = "region";
  // One tab stop for the whole grid; the arrow keys move within it.
  cell.tabIndex = index === 0 ? 0 : -1;
  Object.assign(cell.style, {
    left: `${x * 100}%`,
    top: `${y * 100}%`,
    width: `${width * 100}%`,
    height: `${height * 100}%`,
  });
  cell.addEventListener("click", () => {
    setTabStop(cell);
    regionView.select(index);
  });
  cell.addEventListener("keydown", (event) => {
    const next = moveInGrid(index, event.key, Math.round(1 / width));
    if (next === null) return;
    event.preventDefault();
    const target = cells[next]!;
    setTabStop(target);
    target.focus();
  });
  return cell;
}

function setTabStop(target: HTMLButtonElement): void {
  for (const cell of cells) cell.tabIndex = cell === target ? 0 : -1;
}

function regionName({ index, box: { width } }: RegionMeasurement): string {
  const size = Math.round(1 / width);
  return `Region row ${Math.floor(index / size) + 1}, column ${(index % size) + 1}`;
}

function setStatus(id: string, state: "idle" | "working" | "done" | "error", message: string): void {
  const status = byId(id);
  status.dataset["state"] = state;
  status.textContent = message;
}

/** Some sandboxes throw on the property access itself. */
function browserStorage(): IDBFactory | undefined {
  try {
    return globalThis.indexedDB;
  } catch {
    return undefined;
  }
}

/** Lets the working state paint before synchronous processing. */
function paintStatus(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 50));
}
