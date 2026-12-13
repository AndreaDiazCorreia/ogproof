import type { FingerprintSet, TileDescriptor } from "#contract";
import { createProfile, fingerprintNormalizedImage, normalizeImage } from "#engine";
import type { NormalizedImage } from "#engine";
import { decodeImage } from "../device/image-decoder.ts";
import { serializeReference } from "../index/reference-file.ts";

class DemoError extends Error {}

interface Source {
  readonly image: NormalizedImage;
  readonly width: number;
  readonly height: number;
}

function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`Missing element: ${id}`);
  return found;
}

const picker = element("picker", HTMLInputElement);
const gridSelect = element("grid", HTMLSelectElement);
const status = element("status", HTMLParagraphElement);
const results = element("results", HTMLElement);
const preview = element("preview", HTMLCanvasElement);
const tilePreview = element("tile-preview", HTMLCanvasElement);
const overlay = element("overlay", HTMLDivElement);
const highlight = element("highlight", HTMLDivElement);
const tileRows = element("tiles", HTMLTableSectionElement);
const downloadButton = element("download", HTMLButtonElement);

// Only the latest selection may update the page.
let latestSelection = 0;
let source: Source | null = null;
let fingerprints: FingerprintSet | null = null;
let selected = 0;

picker.addEventListener("change", () => void handleSelection());
gridSelect.addEventListener("change", () => {
  if (!source) return;
  try {
    update(source);
  } catch (error) {
    fail(error);
  }
});
preview.addEventListener("click", (event) => {
  if (!fingerprints) return;
  const grid = fingerprints.profile.grid.size;
  const box = preview.getBoundingClientRect();
  const cell = (offset: number, length: number) =>
    Math.min(grid - 1, Math.max(0, Math.floor((offset / length) * grid)));
  select(cell(event.clientY - box.top, box.height) * grid + cell(event.clientX - box.left, box.width));
});
downloadButton.addEventListener("click", download);

async function handleSelection(): Promise<void> {
  const selection = ++latestSelection;
  const isStale = () => selection !== latestSelection;
  const file = picker.files?.[0];
  source = null;
  fingerprints = null;
  results.hidden = true;
  if (!file) {
    showStatus("idle", "Choose a JPEG, PNG, still WebP or HEIC file to start.");
    return;
  }
  showStatus("working", "Decoding and fingerprinting...");
  try {
    const loaded = await load(file, isStale);
    if (!loaded || isStale()) return;
    source = loaded;
    paint(loaded.image);
    update(loaded);
  } catch (error) {
    if (!isStale()) fail(error);
  }
}

async function load(file: File, isStale: () => boolean): Promise<Source | null> {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new DemoError("The file could not be read.");
  }
  // Let the working state paint before the synchronous part.
  await new Promise((resolve) => setTimeout(resolve, 50));
  if (isStale()) return null;

  const decoded = await decodeImage({ bytes });
  if (!decoded.ok) throw new DemoError(decoded.error.message);
  if (isStale()) return null;
  const { image } = decoded.value;

  // The grid does not change the normalized pixels.
  const profile = createProfile(8);
  if (!profile.ok) throw new DemoError(profile.error.message);
  const normalized = normalizeImage({ image, profile: profile.value });
  if (!normalized.ok) throw new DemoError(normalized.error.message);
  return { image: normalized.value, width: image.width, height: image.height };
}

/** Recomputes every descriptor for the chosen grid and renders it. */
function update({ image, width, height }: Source): void {
  const profile = createProfile(Number(gridSelect.value));
  if (!profile.ok) throw new DemoError(profile.error.message);
  const start = performance.now();
  const result = fingerprintNormalizedImage({ image, profile: profile.value });
  const elapsed = performance.now() - start;
  if (!result.ok) throw new DemoError(result.error.message);
  fingerprints = result.value;

  const grid = fingerprints.profile.grid.size;
  element("global-hash", HTMLElement).textContent = fingerprints.globalHash;
  element("tile-count", HTMLElement).textContent =
    `${fingerprints.tiles.length} (${grid} x ${grid}), ${512 / grid} x ${512 / grid} pixels each`;
  element("source-size", HTMLElement).textContent = `${width} x ${height}`;
  overlay.style.setProperty("--cells", String(grid));
  tileRows.replaceChildren(...fingerprints.tiles.map((tile) => row(tile, grid)));
  results.hidden = false;
  select(0);
  showStatus("done", `Fingerprints computed locally in ${elapsed.toFixed(1)} ms.`);
}

function row(tile: TileDescriptor, grid: number): HTMLTableRowElement {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = String(tile.index);
  const cells = [
    button,
    `${Math.floor(tile.index / grid)}, ${tile.index % grid}`,
    tile.structureHash,
    tile.meanRgb.join(", "),
    tile.stdRgb.join(", "),
    tile.lumaVariance.toFixed(2),
  ];
  const line = document.createElement("tr");
  for (const content of cells) line.insertCell().append(content);
  line.addEventListener("click", () => select(tile.index));
  return line;
}

function select(index: number): void {
  const tile = fingerprints?.tiles[index];
  if (!fingerprints || !tile) return;
  const grid = fingerprints.profile.grid.size;
  tileRows.rows[selected]?.removeAttribute("aria-selected");
  tileRows.rows[index]?.setAttribute("aria-selected", "true");
  selected = index;

  const column = index % grid;
  const line = Math.floor(index / grid);
  const side = 512 / grid;
  Object.assign(highlight.style, {
    left: `${(column / grid) * 100}%`,
    top: `${(line / grid) * 100}%`,
    width: `${100 / grid}%`,
    height: `${100 / grid}%`,
  });
  tilePreview.width = side;
  tilePreview.height = side;
  context(tilePreview).drawImage(preview, column * side, line * side, side, side, 0, 0, side, side);

  const fields = {
    "tile-title": `Tile ${index} (row ${line}, column ${column})`,
    "tile-region": `x ${column * side} to ${(column + 1) * side - 1}, y ${line * side} to ${(line + 1) * side - 1}`,
    "tile-hash": tile.structureHash,
    "tile-mean": tile.meanRgb.join(", "),
    "tile-std": tile.stdRgb.join(", "),
    "tile-variance": String(tile.lumaVariance),
  };
  for (const [id, text] of Object.entries(fields)) element(id, HTMLElement).textContent = text;
}

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const found = canvas.getContext("2d", { colorSpace: "srgb" });
  if (!found) throw new DemoError("This browser does not support 2D canvas.");
  return found;
}

function paint({ rgb }: NormalizedImage): void {
  const target = context(preview);
  const output = target.createImageData(preview.width, preview.height);
  for (let pixel = 0; pixel < preview.width * preview.height; pixel++) {
    output.data.set(rgb.subarray(pixel * 3, pixel * 3 + 3), pixel * 4);
    output.data[pixel * 4 + 3] = 255;
  }
  target.putImageData(output, 0, 0);
}

function fail(error: unknown): void {
  console.error(error);
  fingerprints = null;
  results.hidden = true;
  showStatus(
    "error",
    error instanceof DemoError ? error.message : "Processing failed unexpectedly. See the browser console.",
  );
}

function showStatus(state: "idle" | "working" | "done" | "error", message: string): void {
  status.dataset["state"] = state;
  status.textContent = message;
}

function download(): void {
  if (!fingerprints) return;
  const blob = new Blob([serializeReference(fingerprints)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `ogproof-fingerprint-grid${fingerprints.profile.grid.size}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
