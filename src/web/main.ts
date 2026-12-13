// The ogproof web app: Register and Verify screens. Everything runs in this browser.
import type { Manifest, RegistrationReceipt, Result, VerifiedTimestamp } from "#contract";
import { fingerprintImage } from "#engine";
import { createTimestampVerifier } from "#registry";
import type { DecodedImage, RegionalInspection, RegionMeasurement } from "#engine";
import { APP_PROFILE, SEARCH_MAX_HAMMING } from "./app-config.ts";
import { createBlockHeaderLookup } from "./block-source.ts";
import { serializeBundle } from "./bundle.ts";
import type { VerifiedBundle } from "./bundle.ts";
import { bindDrop } from "./drop-target.ts";
import { bindHold } from "./hold-button.ts";
import { decodeImage } from "./image-decoder.ts";
import { createIndexClient } from "./index-client.ts";
import {
  describeCandidate,
  describePublication,
  describeRecordTimestamp,
  describeSearch,
  OFFLINE_NOTE,
} from "./index-view.ts";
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
import { describeEmptyStage } from "./stage-view.ts";
import { createVerifyFlow } from "./verify-flow.ts";
import type { BundleState, QueryPhoto, QueryState, SearchState, VerifySource } from "./verify-flow.ts";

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
const searchAgain = element("search-again", HTMLButtonElement);
const bundleChoose = element("bundle-choose", HTMLButtonElement);
const photoReplace = element("photo-replace", HTMLButtonElement);
const referenceBox = element("reference-box", HTMLDetailsElement);
/** The timestamp state on screen, listed with the alerts when it is an error. */
let recordTimestampState: RecordTimestampState | null = null;
let shownSource: VerifySource = "bundle";
let shownStatus: QueryState["status"] = "locked";
/** The photo drawn on the Check stage, so it is not redrawn for every state. */
let stagedImage: DecodedImage | null = null;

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
  fingerprint: async (bytes, preview) => {
    const read = await readPhoto(bytes);
    if (!read.ok) return read;
    preview(read.value.image);
    return { ok: true, value: read.value.fingerprints };
  },
  loadKey,
  now: () => new Date(),
  show: showRegistration,
  showPreview,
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
  readPhoto,
  showBundle,
  showQuery,
  search: index ? index.search : null,
  showSource,
  showSearch,
  showRecord,
});

for (const screen of SCREENS) {
  byId(`tab-${screen}`).addEventListener("click", () => showScreen(screen));
}
onPick(registerPhoto, register.select);
onPick(bundlePicker, verify.selectBundle);
onPick(queryPicker, verify.selectPhoto);
byId("stage-action").addEventListener("click", () => {
  (byId("stage-action").dataset["action"] === "bundle" ? bundlePicker : queryPicker).click();
});
bundleChoose.addEventListener("click", () => bundlePicker.click());
photoReplace.addEventListener("click", () => queryPicker.click());
byId("register-choose").addEventListener("click", () => registerPhoto.click());
byId("register-replace").addEventListener("click", () => registerPhoto.click());
searchAgain.addEventListener("click", () => void verify.searchCurrent());
bindDrop(byId("verify-stage"), window, dropOnVerify, highlight("verify-stage"));
bindDrop(byId("register-stage"), window, (file) => void register.select(file), highlight("register-stage"));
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
if (!index) {
  element("source-search", HTMLButtonElement).disabled = true;
  // Without a server, saving the bundle is the main thing left to do.
  byId("download").classList.add("primary");
  byId("publish").classList.remove("primary");
}
// Added here because the standalone file's policy blocks every image source.
if (!standalone) addIcon();
verify.start();
showPublication(NOT_PUBLISHED);
void showKey();

/** The brand ring, inline so that no file is requested. */
function addIcon(): void {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.5" fill="none" stroke="#45dccd" stroke-width="3"/></svg>';
  const link = document.createElement("link");
  link.rel = "icon";
  link.href = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  document.head.append(link);
}

/** Each screen names itself in its heading and offers only the way to the other. */
function showScreen(screen: (typeof SCREENS)[number]): void {
  for (const other of SCREENS) {
    byId(`screen-${other}`).hidden = other !== screen;
    byId(`tab-${other}`).hidden = other === screen;
  }
  document.title = screen === "verify" ? "ogproof - check a photo" : "ogproof - register a photo";
  // The button just used is gone, so focus moves to where the user arrived.
  byId(screen === "verify" ? "verify-title" : "register-title").focus();
}

function dropOnVerify(file: File): void {
  if (file.type === "application/json" || file.name.toLowerCase().endsWith(".json")) {
    verify.setSource("bundle");
    void verify.selectBundle(file);
  } else if (queryPicker.disabled) {
    setStatus("query-status", "error", "Import a reference bundle before choosing a photo.");
  } else {
    void verify.selectPhoto(file);
  }
}

function highlight(id: string): (active: boolean) => void {
  return (active) => {
    byId(id).dataset["dragging"] = String(active);
  };
}

/** Decodes and fingerprints on this device; both screens show the same pixels they measure. */
async function readPhoto(bytes: Uint8Array): Promise<Result<QueryPhoto>> {
  await paintStatus();
  const decoded = await decodeImage({ bytes });
  if (!decoded.ok) return decoded;
  const { image } = decoded.value;
  try {
    const fingerprints = fingerprintImage({ image, profile: APP_PROFILE });
    if (!fingerprints.ok) return fingerprints;
    return { ok: true, value: { image, fingerprints: fingerprints.value } };
  } catch {
    const message = "The image could not be processed. It may be too large for this device.";
    return { ok: false, error: { code: "invalid_image", message } };
  }
}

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

/** The photo being registered, shown from memory only. */
function showPreview(image: DecodedImage | null): void {
  const target = element("register-canvas", HTMLCanvasElement);
  try {
    paintPhoto(byId("register-frame"), target, image);
  } catch (error) {
    console.error(error);
    paintPhoto(byId("register-frame"), target, null);
  }
  const shown = !byId("register-frame").hidden;
  if (shown && byId("register-empty").contains(document.activeElement)) byId("register-title").focus();
  byId("register-empty").hidden = shown;
  byId("register-replace").hidden = !shown;
}

function showRegistration(state: RegisterState): void {
  byId("registration").hidden = state.status !== "created";
  const working = state.status === "working";
  byId("register-empty-title").textContent = working ? "Reading the photo..." : "Drop the photo to register";
  if (working && document.activeElement === byId("register-choose")) {
    byId("register-title").focus({ preventScroll: true });
  }
  byId("register-choose").hidden = working;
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
      "Signed with a processing profile this page no longer uses. The index still accepts it, but this page cannot compare against it.";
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
  // Once acknowledged, sending again is a rare action and no longer the main one.
  button.classList.toggle("primary", index !== null && !view.receipt);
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
  shownSource = source;
  for (const each of ["bundle", "search"] as const) {
    byId(`source-${each}`).setAttribute("aria-pressed", String(each === source));
  }
  byId("bundle-card").hidden = source !== "bundle";
  // An error about an import says nothing about the other source.
  setStatus("bundle-status", "idle", "");
  // Only a search sends anything, and only a build without a server needs to say why not.
  byId("source-details").hidden = index !== null && source !== "search";
  byId("source-summary").textContent = index ? "What search sends" : "Why index search is off";
  byId("source-note").textContent = index
    ? "Searching sends only the photo's global hash and the processing settings to the index server."
    : OFFLINE_NOTE;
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
  const summary = state && describeSearch(state, SEARCH_MAX_HAMMING);
  byId("search-headline").textContent = summary?.headline ?? "";
  byId("search-notes").replaceChildren(...paragraphs(summary?.notes ?? []));
  showCandidateList();
  showAlerts();
}

/** Marks the selection, and names on the folded box what opening it offers. */
function showCandidateList(): void {
  const selected = shownSearch?.selected ?? null;
  const count = shownSearch?.candidates.length ?? 0;
  for (const button of byId("candidates").querySelectorAll<HTMLButtonElement>(".candidate")) {
    const chosen = button.dataset["id"] === selected;
    button.setAttribute("aria-pressed", String(chosen));
    button.querySelector(".candidate-state")!.textContent = chosen ? "Selected" : "Compare";
  }
  byId("reference-summary").textContent =
    count > 1 ? `Change reference (${count} found) and details` : "Reference details and source";
}

/** Folds the choice away once a photo is compared, and keeps it open until then. */
function foldReference(folded: boolean): void {
  const summary = byId("reference-summary");
  summary.hidden = !folded;
  // Focus must not be left inside the part that closes.
  const hadFocus = folded && referenceBox.contains(document.activeElement);
  referenceBox.open = !folded;
  if (hadFocus) summary.focus({ preventScroll: true });
}

/** What limits the answer stays at the top of the rail, above the result. */
function showAlerts(): void {
  const alerts = [
    ...(shownSearch ? describeSearch(shownSearch, SEARCH_MAX_HAMMING).warnings : []),
    ...(recordTimestampState === "error" ? ["Reference timestamp error. See Reference details."] : []),
  ];
  const region = byId("alerts");
  region.hidden = alerts.length === 0;
  // Unchanged alerts are left alone, so they are not announced again.
  if (region.textContent !== alerts.join("")) region.replaceChildren(...paragraphs(alerts));
}

function paragraphs(texts: readonly string[]): HTMLParagraphElement[] {
  return texts.map((text) => {
    const paragraph = document.createElement("p");
    paragraph.textContent = text;
    return paragraph;
  });
}

function createCandidate(candidate: Candidate, position: number): HTMLLIElement {
  const { bundle, globalDistance } = candidate;
  const { registrationId, payload } = bundle.reference.manifest;
  const view = describeCandidate(candidate, position);
  const item = document.createElement("li");
  const button = document.createElement("button");
  button.type = "button";
  button.className = "candidate";
  button.dataset["id"] = registrationId;
  const span = (className: string, text: string) => {
    const part = document.createElement("span");
    part.className = className;
    part.textContent = text;
    return part;
  };
  button.append(
    span("candidate-name", `${view.name} · ${view.shortId}`),
    span("candidate-state", "Compare"),
    span("", view.agreement),
    span("hint", view.claimed),
  );
  button.addEventListener("click", () => verify.selectCandidate(registrationId));

  const details = document.createElement("details");
  // A timestamp problem must not stay folded away.
  details.open = bundle.timestamp.status === "error";
  const toggle = document.createElement("summary");
  toggle.textContent = "Key and integrity";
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
  item.append(button, details);
  return item;
}

/** Each showing checks the timestamp again, so a failed or pending check can be retried. */
function showRecord(record: VerifiedBundle | null): void {
  const check = ++latestRecordCheck;
  byId("record").hidden = !record;
  byId("selected-reference").hidden = !record;
  element("record-details", HTMLDetailsElement).open = false;
  if (!record) {
    recordTimestampState = null;
    return showAlerts();
  }
  const { registrationId, payload } = record.reference.manifest;
  const position = shownSearch?.candidates.findIndex(({ bundle }) => bundle === record) ?? -1;
  const chosen = shownSearch?.candidates[position];
  const name = chosen ? describeCandidate(chosen, position).name : "Imported bundle";
  byId("compared-with").textContent = `${name} · ${registrationId.slice(0, 12)}`;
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
  // A timestamp problem must not stay folded away.
  if (state === "error") {
    referenceBox.open = true;
    element("record-details", HTMLDetailsElement).open = true;
  }
  showAlerts();
}

function showBundle(state: BundleState): void {
  bundleChoose.textContent = state.status === "verified" ? "Replace the bundle" : "Import a bundle";
  if (state.status === "working") return setStatus("bundle-status", "working", "Verifying the bundle...");
  if (state.status === "error") {
    return setStatus("bundle-status", "error", `Bundle rejected. ${state.message}`);
  }
  setStatus("bundle-status", "idle", "");
}

function showQuery(state: QueryState): void {
  shownStatus = state.status;
  regionView.clear();
  byId("result").hidden = true;
  byId("verdict").hidden = true;
  if (state.status !== "compared") foldReference(false);
  queryPicker.disabled = state.status === "locked";
  try {
    showStagedPhoto(state.image ?? null);
  } catch (error) {
    showStagedPhoto(null);
    return setStatus("query-status", "error", error instanceof Error ? error.message : "Display failed.");
  }
  switch (state.status) {
    case "locked":
      return setStatus(
        "query-status",
        "idle",
        state.image ? "Import a reference bundle to compare this photo." : "Import a reference bundle to start.",
      );
    case "ready":
      return setStatus("query-status", "idle", "Choose the copy to check.");
    case "search-ready":
      return setStatus("query-status", "idle", state.image ? "Not searched yet." : "Choose a photo to search for.");
    case "working":
      return setStatus("query-status", "working", "Fingerprinting and comparing on this device...");
    case "searching":
      return setStatus("query-status", "working", "Fingerprinting on this device and searching the index...");
    case "searched":
      return setStatus(
        "query-status",
        "done",
        shownSearch?.candidates.length ? "Search finished. Choose a reference to compare." : "Search finished: no match found.",
      );
    case "error":
      return setStatus("query-status", "error", state.message);
    case "compared":
      // The verdict takes the status line's place above the photo.
      setStatus("query-status", "done", "");
      render(state.result);
      foldReference(recordTimestampState !== "error");
      // The view controls are at the top of the rail, wherever it was scrolled to.
      byId("verify-rail").scrollTop = 0;
      return;
  }
}

/** Draws the photo, or the words for an empty stage, and offers the actions that fit. */
function showStagedPhoto(image: DecodedImage | null): void {
  if (image !== stagedImage) {
    stagedImage = null;
    paintPhoto(byId("frame"), canvas, image);
    stagedImage = image;
  }
  const empty = byId("stage-empty");
  const view = describeEmptyStage(shownStatus, shownSource, { canSearch: index !== null });
  // Focus must not be left on a control that is about to disappear.
  if ((image || view.action === null) && empty.contains(document.activeElement)) {
    byId("verify-title").focus({ preventScroll: true });
  }
  empty.hidden = !!image;
  byId("stage-title").textContent = view.title;
  byId("stage-message").textContent = view.message;
  byId("stage-formats").textContent = view.formats;
  const action = byId("stage-action");
  action.hidden = view.action === null;
  action.textContent = view.actionLabel;
  action.dataset["action"] = view.action ?? "";

  const locked = shownStatus === "locked";
  // The empty stage already offers the import, so the rail does not repeat it.
  bundleChoose.hidden = locked && !image;
  bundleChoose.classList.toggle("primary", locked);
  photoReplace.hidden = !image;
  photoReplace.disabled = locked;
  searchAgain.hidden =
    !image || shownSource !== "search" || (shownStatus !== "search-ready" && shownStatus !== "error");
}

/** Draws the upright photo, scaled down when large. Boxes are relative, so they still fit. */
function paintPhoto(frame: HTMLElement, target: HTMLCanvasElement, image: DecodedImage | null): void {
  frame.hidden = true;
  target.width = 0;
  target.height = 0;
  if (!image) return;
  const { data, width, height } = image;
  const full = document.createElement("canvas");
  full.width = width;
  full.height = height;
  const pixels = context(full).createImageData(width, height);
  pixels.data.set(data);
  context(full).putImageData(pixels, 0, 0);
  const scale = Math.min(1, MAX_DISPLAY_SIDE / Math.max(width, height));
  target.width = Math.max(1, Math.round(width * scale));
  target.height = Math.max(1, Math.round(height * scale));
  context(target).drawImage(full, 0, 0, target.width, target.height);
  full.width = 0;
  full.height = 0;
  // The stylesheet fits the frame inside the stage from these, at the canvas's shape,
  // so percentage boxes line up at every size.
  frame.style.setProperty("--ratio", String(target.width / target.height));
  frame.style.setProperty("--natural", `${target.width}px`);
  frame.hidden = false;
}

function context(target: HTMLCanvasElement): CanvasRenderingContext2D {
  const found = target.getContext("2d", { colorSpace: "srgb" });
  if (!found) throw new Error("This browser could not create a canvas of the image size.");
  return found;
}

function render(inspection: RegionalInspection): void {
  const summary = summarizeResult(inspection);
  byId("headline").textContent = summary.headline;
  byId("coverage").textContent = summary.coverage;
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
  byId("verdict").dataset["tone"] = summary.tone;
  byId("verdict").hidden = false;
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
  // The count above the photo follows the view, so it matches the outlines shown.
  const detail = inspection ? summarizeResult(inspection, mode).detail : "";
  if (byId("verdict-detail").textContent !== detail) byId("verdict-detail").textContent = detail;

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

/** Open in the rail only while a region is selected; the photo keeps its size. */
function showInspector(inspection: RegionalInspection | null, selected: number | null): void {
  const region = selected === null ? undefined : inspection?.regions[selected];
  byId("inspector").hidden = !region;
  byId("stage-hint").hidden = !!region;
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
