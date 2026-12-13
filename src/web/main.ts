// The ogproof web app: Register and Verify screens. Everything runs in this browser.
import { fingerprintImage } from "#engine";
import type { DecodedImage, RegionalInspection, RegionMeasurement } from "#engine";
import { APP_PROFILE } from "./app-config.ts";
import { computeFingerprint, decodeImage } from "./image-decoder.ts";
import { createKeyLoader, keyFingerprint } from "./key-store.ts";
import { createRegisterFlow } from "./register-flow.ts";
import type { RegisterState } from "./register-flow.ts";
import {
  createRegionView,
  describeRegion,
  heatColor,
  moveInGrid,
  overlayFor,
  regionCounts,
  summarizeRegion,
  VIEW_MODES,
} from "./region-view.ts";
import type { RegionViewState, ViewMode } from "./region-view.ts";
import { createVerifyFlow } from "./verify-flow.ts";
import type { BundleState, QueryState } from "./verify-flow.ts";

const MAX_DISPLAY_SIDE = 1600;
const SCREENS = ["register", "verify"] as const;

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

const regionView = createRegionView(showRegions);
/** One button per region of the inspection on screen, in row-major order. */
let cells: HTMLButtonElement[] = [];
let shownInspection: RegionalInspection | null = null;

const loadKey = createKeyLoader(browserStorage());

const register = createRegisterFlow({
  fingerprint: async (bytes) => {
    await paintStatus();
    return computeFingerprint({ image: { bytes }, profile: APP_PROFILE });
  },
  loadKey,
  now: () => new Date(),
  show: showRegistration,
});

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
for (const mode of VIEW_MODES) {
  byId(`view-${mode}`).addEventListener("click", () => regionView.setMode(mode));
}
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
  try {
    const { mode, fingerprint } = await loadKey();
    const session = mode === "session";
    byId("key-title").textContent = session ? "Session-only signing key" : "Signing key saved in this browser";
    byId("key-note").textContent = session
      ? "Browser storage is unavailable. This key will not survive: it is lost when you close or reload this page. Bundles you download still verify."
      : "It is reused after a reload. This app does not offer key export. Clearing this site's data deletes it for good. Downloaded bundles still verify.";
    byId("key-id").textContent = fingerprint;
    byId("key-panel").dataset["mode"] = mode;
  } catch (error) {
    console.error(error);
    byId("key-title").textContent = "Signing key unavailable";
    byId("key-note").textContent = `${error instanceof Error ? error.message : "Unknown error."} Choosing a photo tries again.`;
    byId("key-id").textContent = "";
    byId("key-panel").dataset["mode"] = "error";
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
  setStatus("register-status", "done", "Created locally. Not published anywhere.");
  void showKey();
}

function download(): void {
  const registration = register.current();
  if (!registration) return;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([registration.bundleText], { type: "application/json" }));
  link.download = `ogproof-bundle-${registration.manifest.registrationId.slice(0, 12)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function showBundle(state: BundleState): void {
  byId("reference").hidden = state.status !== "verified";
  if (state.status === "working") return setStatus("bundle-status", "working", "Verifying the bundle...");
  if (state.status === "error") {
    return setStatus("bundle-status", "error", `Bundle rejected. ${state.message}`);
  }
  const { reference, timestamp, hasTimestampProof } = state.bundle;
  const { registrationId, payload } = reference.manifest;
  byId("reference-id").textContent = registrationId;
  byId("reference-key").textContent = keyFingerprint(payload.publicKey);
  byId("reference-time").textContent = payload.claimedAt ?? "Not declared";
  byId("reference-timestamp").textContent =
    timestamp.status === "error"
      ? `Error: ${timestamp.message}`
      : hasTimestampProof
        ? "Not checked. A proof is included, but this page has no Bitcoin chain verifier."
        : "Not checked. The bundle includes no timestamp proof.";
  setStatus("bundle-status", "done", "Manifest integrity verified on this device.");
}

function showQuery(state: QueryState): void {
  clearResult();
  queryPicker.disabled = state.status === "locked";
  switch (state.status) {
    case "locked":
      return setStatus("query-status", "idle", "Verify a bundle first.");
    case "ready":
      return setStatus("query-status", "idle", "Choose the copy to check.");
    case "working":
      return setStatus("query-status", "working", "Fingerprinting and comparing on this device...");
    case "error":
      return setStatus("query-status", "error", state.message);
    case "compared":
      try {
        paint(state.image);
      } catch (error) {
        clearResult();
        return setStatus("query-status", "error", error instanceof Error ? error.message : "Display failed.");
      }
      render(state.result);
      return setStatus("query-status", "done", "Compared on this device.");
  }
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
  byId("frame").style.width = `min(100%, ${canvas.width}px, ${(70 * canvas.width) / canvas.height}vh)`;
  byId("frame").hidden = false;
}

function context(target: HTMLCanvasElement): CanvasRenderingContext2D {
  const found = target.getContext("2d", { colorSpace: "srgb" });
  if (!found) throw new Error("This browser could not create a canvas of the image size.");
  return found;
}

const HEADLINES = {
  differences_detected: {
    tone: "different",
    headline: "Differences detected relative to the reference",
    explanation:
      "At least one region is above a color or structure threshold. Recompression or color processing can also cause this.",
  },
  inconclusive: {
    tone: "neutral",
    headline: "Inconclusive",
    explanation:
      "No region is above a threshold, but some are too flat to compare structure, so a structural change there cannot be ruled out.",
  },
  no_differences_detected: {
    tone: "same",
    headline: "No differences detected",
    explanation:
      "No region is above the thresholds. This does not show that the files are identical: fine details can be missed.",
  },
} as const;

const MODE_NOTES: Record<ViewMode, string> = {
  combined:
    "Shade: the larger of the structure and color values, each on its own fixed scale. Hatched regions have no usable structure, so their shade is color only.",
  structure:
    "Shade: structure hash distance out of 64 bits. Gray hatched regions have too little texture: structure is unavailable there, which does not mean unchanged.",
  color:
    "Shade: the larger of the mean and standard deviation RGB channel deltas, out of 255. Flat regions are measured like any other.",
};

byId("ramp").style.background =
  `linear-gradient(to right, ${[0, 0.25, 0.5, 0.75, 1].map((strength) => heatColor(strength)).join(", ")})`;

function render(inspection: RegionalInspection): void {
  const { status, globalDistance, exceedsGlobalThreshold, policy } = inspection;
  const { tone, headline, explanation } = HEADLINES[status];
  const counts = regionCounts(inspection);
  byId("headline").textContent = headline;
  byId("explanation").textContent = explanation;
  byId("global-note").textContent = exceedsGlobalThreshold
    ? `Global distance ${globalDistance} of 64 bits, above the search cutoff of ${policy.globalMaxHamming}. The cutoff picks candidate references in a search; you chose this reference, so every region is still compared. A high value can come from large edits, different framing or a different photo.`
    : `Global distance ${globalDistance} of 64 bits, within the search cutoff of ${policy.globalMaxHamming}. It is context only.`;
  byId("counts").textContent =
    `${counts.different} of ${counts.total} regions are above at least one threshold and ${counts.inconclusive} are inconclusive. ` +
    `Color above threshold: ${counts.color}. Structure above threshold: ${counts.structure}. ` +
    `Structure unavailable (too little texture): ${counts.structureUnavailable}.`;
  regionView.load(inspection);
  byId("result").dataset["tone"] = tone;
  byId("result").hidden = false;
}

function showRegions({ inspection, mode, selected }: RegionViewState): void {
  for (const each of VIEW_MODES) byId(`view-${each}`).setAttribute("aria-pressed", String(each === mode));
  byId("mode-note").textContent = MODE_NOTES[mode];
  if (inspection !== shownInspection) {
    shownInspection = inspection;
    cells = inspection ? inspection.regions.map(createCell) : [];
    regionLayer.replaceChildren(...cells);
  }
  cells.forEach((cell, index) => {
    const region = inspection!.regions[index]!;
    const { strength, structureMissing } = overlayFor(region, mode);
    cell.style.backgroundColor = strength === null ? "" : heatColor(strength);
    cell.classList.toggle("unavailable", strength === null);
    cell.classList.toggle("no-structure", structureMissing);
    cell.setAttribute("aria-pressed", String(index === selected));
    cell.setAttribute("aria-label", `${regionName(region)}: ${summarizeRegion(region)}`);
  });
  showDetails(inspection, selected);
}

function showDetails(inspection: RegionalInspection | null, selected: number | null): void {
  const region = selected === null ? undefined : inspection?.regions[selected];
  byId("region-title").textContent = region ? regionName(region) : "No region selected";
  byId("region-summary").textContent = region
    ? summarizeRegion(region)
    : "Click a region of the photo, or focus one, move with the arrow keys and press Enter.";
  byId("region-values").replaceChildren(
    ...(inspection && region ? describeRegion(region, inspection) : []).flatMap(([label, value]) => {
      const term = document.createElement("dt");
      term.textContent = label;
      const detail = document.createElement("dd");
      detail.textContent = value;
      return [term, detail];
    }),
  );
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
