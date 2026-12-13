import type {
  ComparisonPolicy,
  ComparisonResult,
  FingerprintSet,
  ProcessingProfile,
  RegionResult,
} from "#contract";
import { compareVisualOnly, createProfile, fingerprintImage } from "#engine";
import type { DecodedImage } from "#engine";
import { computeFingerprint, decodeImage } from "../device/image-decoder.ts";
import { parseReference, serializeReference } from "../index/reference-file.ts";

class DemoError extends Error {}

const MAX_REFERENCE_FILE_BYTES = 1_000_000;
const MAX_DISPLAY_SIDE = 1600;
const THRESHOLDS = [
  "globalMaxHamming",
  "structureMaxHamming",
  "meanColorMaxDelta",
  "stdColorMaxDelta",
  "flatVarianceThreshold",
] as const;

function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`Missing element: ${id}`);
  return found;
}

const gridSelect = element("grid", HTMLSelectElement);
const referencePicker = element("reference-picker", HTMLInputElement);
const referenceImport = element("reference-import", HTMLInputElement);
const queryPicker = element("query-picker", HTMLInputElement);
const canvas = element("query-canvas", HTMLCanvasElement);
const boxes = element("boxes", HTMLDivElement);
const rows = element("regions", HTMLTableSectionElement);
const showInconclusive = element("show-inconclusive", HTMLInputElement);

// Only fingerprints are retained; reference pixels and bytes stay local to their loader.
let reference: FingerprintSet | null = null;
let query: FingerprintSet | null = null;
// Only the latest selection may update the page.
let latestReference = 0;
let latestQuery = 0;

referencePicker.addEventListener("change", () => void setReference(referencePicker, fromPhoto));
referenceImport.addEventListener("change", () => void setReference(referenceImport, fromJson));
queryPicker.addEventListener("change", () => void setQuery());
showInconclusive.addEventListener("change", compare);
for (const id of THRESHOLDS) element(id, HTMLInputElement).addEventListener("input", compare);
element("export", HTMLButtonElement).addEventListener("click", exportReference);
element("clear", HTMLButtonElement).addEventListener("click", () => {
  latestReference++;
  dropReference();
  showStatus("reference-status", "idle", "No reference yet.");
});

async function setReference(
  input: HTMLInputElement,
  load: (file: File) => Promise<FingerprintSet>,
): Promise<void> {
  const file = input.files?.[0];
  // Release the file selection at once.
  input.value = "";
  if (!file) return;
  const selection = ++latestReference;
  dropReference();
  showStatus("reference-status", "working", "Reading the reference...");
  try {
    const loaded = await load(file);
    if (selection !== latestReference) return;
    reference = loaded;
    const grid = loaded.profile.grid.size;
    gridSelect.value = String(grid);
    gridSelect.disabled = true;
    element("reference-hash", HTMLElement).textContent = loaded.globalHash;
    element("reference-grid", HTMLElement).textContent = `${grid} x ${grid}`;
    element("reference-summary", HTMLElement).hidden = false;
    queryPicker.disabled = false;
    showStatus("reference-status", "done", "Reference fingerprints kept. The reference file and pixels were released.");
    showStatus("query-status", "idle", "Choose the copy to check.");
  } catch (error) {
    if (selection === latestReference) fail("reference-status", error);
  }
}

async function fromPhoto(file: File): Promise<FingerprintSet> {
  const profile = selectedProfile(Number(gridSelect.value));
  const bytes = await readBytes(file);
  await paintStatus();
  const result = await computeFingerprint({ image: { bytes }, profile });
  if (!result.ok) throw new DemoError(result.error.message);
  return result.value;
}

async function fromJson(file: File): Promise<FingerprintSet> {
  if (file.size > MAX_REFERENCE_FILE_BYTES) throw new DemoError("The reference file is too large.");
  const result = parseReference(new TextDecoder().decode(await readBytes(file)));
  if (!result.ok) throw new DemoError(result.error.message);
  return result.value;
}

function dropReference(): void {
  reference = null;
  gridSelect.disabled = false;
  element("reference-summary", HTMLElement).hidden = true;
  queryPicker.disabled = true;
  queryPicker.value = "";
  dropQuery();
  showStatus("query-status", "idle", "Set a reference first.");
}

function dropQuery(): void {
  latestQuery++;
  query = null;
  canvas.width = 0;
  canvas.height = 0;
  element("viewer", HTMLElement).hidden = true;
  hideResult();
}

async function setQuery(): Promise<void> {
  const file = queryPicker.files?.[0];
  dropQuery();
  if (!file || !reference) return;
  const selection = latestQuery;
  const profile = reference.profile;
  showStatus("query-status", "working", "Decoding and fingerprinting...");
  try {
    const bytes = await readBytes(file);
    await paintStatus();
    if (selection !== latestQuery) return;
    const decoded = await decodeImage({ bytes });
    if (!decoded.ok) throw new DemoError(decoded.error.message);
    if (selection !== latestQuery) return;
    const fingerprints = fingerprintImage({ image: decoded.value.image, profile });
    if (!fingerprints.ok) throw new DemoError(fingerprints.error.message);
    paint(decoded.value.image);
    query = fingerprints.value;
    element("viewer", HTMLElement).hidden = false;
    compare();
  } catch (error) {
    if (selection === latestQuery) fail("query-status", error);
  }
}

/** Shows the upright copy, scaled down when large. Boxes are relative, so they still fit. */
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
}

function context(target: HTMLCanvasElement): CanvasRenderingContext2D {
  const found = target.getContext("2d", { colorSpace: "srgb" });
  if (!found) throw new DemoError("This browser could not create a canvas of the image size.");
  return found;
}

function compare(): void {
  if (!reference || !query) return;
  const values = Object.fromEntries(
    THRESHOLDS.map((id) => {
      const text = element(id, HTMLInputElement).value;
      // Number("") is 0, which would silently become a threshold.
      return [id, text === "" ? NaN : Number(text)];
    }),
  ) as Record<(typeof THRESHOLDS)[number], number>;
  const policy: ComparisonPolicy = {
    id: "ogproof-comparison",
    version: 1,
    decisionRule: "structure-or-color-v1",
    ...values,
  };
  const result = compareVisualOnly({ query, reference, policy });
  if (!result.ok) {
    hideResult();
    showStatus("query-status", "error", result.error.message);
    return;
  }
  render(result.value, policy);
  showStatus("query-status", "done", "Compared locally. No cryptographic verification was performed.");
}

function render({ eligibility, globalDistance, visual }: ComparisonResult, policy: ComparisonPolicy): void {
  const regions = visual?.regions ?? [];
  const differences = regions.filter((region) => region.status === "difference_detected");
  const inconclusive = regions.filter((region) => region.status === "inconclusive");

  let headline = "Outside candidate threshold";
  let explanation =
    "The global fingerprints are too far apart under these thresholds, so no regions were compared and no boxes are drawn.";
  if (visual?.status === "differences_detected") {
    headline = "Differences detected relative to the reference";
    explanation =
      "Red boxes mark regions of this copy whose color or structure exceeds a threshold. Recompression or color processing can also cause this.";
  } else if (visual?.status === "inconclusive") {
    headline = "Inconclusive";
    explanation =
      "No region exceeded a threshold, but some are too flat for a structure comparison, so a change there cannot be ruled out.";
  } else if (visual?.status === "no_differences_detected") {
    headline = "No differences detected";
    explanation =
      "No region exceeded these thresholds. This does not show that the images are identical: small changes can be missed.";
  }
  element("headline", HTMLElement).textContent = headline;
  element("explanation", HTMLElement).textContent = explanation;
  element("global-distance", HTMLElement).textContent =
    `${globalDistance} of 64 bits (candidate limit ${policy.globalMaxHamming}, ${eligibility === "within_threshold" ? "within" : "outside"})`;
  element("difference-count", HTMLElement).textContent = visual
    ? `${differences.length} of ${regions.length}`
    : "Not compared";
  element("inconclusive-count", HTMLElement).textContent = visual
    ? `${inconclusive.length} of ${regions.length}`
    : "Not compared";

  const shown = showInconclusive.checked ? [...inconclusive, ...differences] : differences;
  boxes.replaceChildren(...shown.map(box));
  const listed = [...differences, ...inconclusive];
  rows.replaceChildren(...listed.map(row));
  element("region-table", HTMLElement).hidden = listed.length === 0;
  element("result", HTMLElement).hidden = false;
}

function box({ box: { x, y, width, height }, status }: RegionResult): HTMLDivElement {
  const div = document.createElement("div");
  div.className = `box ${status === "difference_detected" ? "difference" : "inconclusive"}`;
  Object.assign(div.style, {
    left: `${x * 100}%`,
    top: `${y * 100}%`,
    width: `${width * 100}%`,
    height: `${height * 100}%`,
  });
  return div;
}

function row(region: RegionResult): HTMLTableRowElement {
  const grid = Math.round(1 / region.box.width);
  const line = document.createElement("tr");
  for (const content of [
    region.index,
    `${Math.floor(region.index / grid)}, ${region.index % grid}`,
    region.status === "difference_detected" ? "Difference" : "Inconclusive",
    region.structureDistance,
    region.meanColorDistance,
    region.stdColorDistance,
  ]) {
    line.insertCell().textContent = String(content);
  }
  return line;
}

function hideResult(): void {
  boxes.replaceChildren();
  rows.replaceChildren();
  element("result", HTMLElement).hidden = true;
  element("region-table", HTMLElement).hidden = true;
}

function selectedProfile(size: number): ProcessingProfile {
  const profile = createProfile(size);
  if (!profile.ok) throw new DemoError(profile.error.message);
  return profile.value;
}

async function readBytes(file: File): Promise<Uint8Array> {
  try {
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new DemoError("The file could not be read.");
  }
}

/** Lets the working state paint before synchronous processing. */
const paintStatus = () => new Promise((resolve) => setTimeout(resolve, 50));

function exportReference(): void {
  if (!reference) return;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([serializeReference(reference)], { type: "application/json" }));
  link.download = `ogproof-UNSIGNED-reference-grid${reference.profile.grid.size}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function fail(id: string, error: unknown): void {
  console.error(error);
  showStatus(
    id,
    "error",
    error instanceof DemoError ? error.message : "Processing failed unexpectedly. See the browser console.",
  );
}

function showStatus(id: string, state: "idle" | "working" | "done" | "error", message: string): void {
  const status = element(id, HTMLParagraphElement);
  status.dataset["state"] = state;
  status.textContent = message;
}
