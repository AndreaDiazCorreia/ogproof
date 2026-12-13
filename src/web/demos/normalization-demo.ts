import { createProfile, normalizeImage } from "#engine";
import type { NormalizedImage } from "#engine";
import { decodeImage } from "../device/image-decoder.ts";

class DemoError extends Error {}

interface Processed {
  readonly image: NormalizedImage;
  readonly width: number;
  readonly height: number;
  readonly orientationTag: string;
  readonly decodeMs: number;
  readonly normalizeMs: number;
}

function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`Missing element: ${id}`);
  return found;
}

const picker = element("picker", HTMLInputElement);
const status = element("status", HTMLParagraphElement);
const results = element("results", HTMLElement);
const gridSelect = element("grid", HTMLSelectElement);
const rgbCanvas = element("rgb", HTMLCanvasElement);
const luminanceCanvas = element("luminance", HTMLCanvasElement);
const downloadButton = element("download", HTMLButtonElement);

// Only the latest selection may update the page.
let latestSelection = 0;

picker.addEventListener("change", () => void handleSelection());
gridSelect.addEventListener("change", showGrid);
downloadButton.addEventListener("click", download);
showGrid();

async function handleSelection(): Promise<void> {
  const selection = ++latestSelection;
  const isStale = () => selection !== latestSelection;
  const file = picker.files?.[0];
  results.hidden = true;
  if (!file) {
    showStatus("idle", "Choose a JPEG, PNG, still WebP or HEIC file to start.");
    return;
  }
  showStatus("working", "Decoding and normalizing...");
  try {
    const processed = await processFile(file, isStale);
    if (!processed || isStale()) return;
    render(processed);
    showStatus("done", "Done. Processed locally in this browser.");
  } catch (error) {
    if (isStale()) return;
    console.error(error);
    showStatus(
      "error",
      error instanceof DemoError ? error.message : "Processing failed unexpectedly. See the browser console.",
    );
  }
}

async function processFile(file: File, isStale: () => boolean): Promise<Processed | null> {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new DemoError("The file could not be read.");
  }
  // Let the working state paint before the synchronous part.
  await new Promise((resolve) => setTimeout(resolve, 50));
  if (isStale()) return null;

  const decodeStart = performance.now();
  const decoded = await decodeImage({ bytes });
  if (!decoded.ok) throw new DemoError(decoded.error.message);
  if (isStale()) return null;
  const { image, orientationTag } = decoded.value;

  // The grid does not change the normalized pixels.
  const profile = createProfile(8);
  if (!profile.ok) throw new DemoError(profile.error.message);
  const normalizeStart = performance.now();
  const result = normalizeImage({ image, profile: profile.value });
  const end = performance.now();
  if (!result.ok) throw new DemoError(result.error.message);
  return {
    image: result.value,
    width: image.width,
    height: image.height,
    orientationTag,
    decodeMs: normalizeStart - decodeStart,
    normalizeMs: end - normalizeStart,
  };
}

function render({ image, width, height, orientationTag, decodeMs, normalizeMs }: Processed): void {
  const { rgb, luminance } = image;
  paint(rgbCanvas, (pixel, channel) => rgb[pixel * 3 + channel]!);
  paint(luminanceCanvas, (pixel) => luminance[pixel]!);
  const fields = {
    "source-size": `${width} x ${height}`,
    orientation: orientationTag,
    "output-size": `${image.width} x ${image.height} (RGB and luminance)`,
    "decode-time": `${decodeMs.toFixed(1)} ms`,
    "normalize-time": `${normalizeMs.toFixed(1)} ms`,
  };
  for (const [id, text] of Object.entries(fields)) element(id, HTMLElement).textContent = text;
  results.hidden = false;
}

function paint(canvas: HTMLCanvasElement, value: (pixel: number, channel: number) => number): void {
  const context = canvas.getContext("2d", { colorSpace: "srgb" });
  if (!context) throw new DemoError("This browser does not support 2D canvas.");
  const output = context.createImageData(canvas.width, canvas.height);
  for (let pixel = 0; pixel < canvas.width * canvas.height; pixel++) {
    for (let channel = 0; channel < 3; channel++) {
      output.data[pixel * 4 + channel] = value(pixel, channel);
    }
    output.data[pixel * 4 + 3] = 255;
  }
  context.putImageData(output, 0, 0);
}

function showStatus(state: "idle" | "working" | "done" | "error", message: string): void {
  status.dataset["state"] = state;
  status.textContent = message;
}

function showGrid(): void {
  const cells = Number(gridSelect.value);
  for (const overlay of document.querySelectorAll<HTMLElement>(".grid")) {
    overlay.hidden = cells === 0;
    if (cells > 0) overlay.style.setProperty("--cells", String(cells));
  }
}

function download(): void {
  rgbCanvas.toBlob((blob) => {
    if (!blob) {
      showStatus("error", "The browser could not create the PNG.");
      return;
    }
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "ogproof-normalized-512.png";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }, "image/png");
}
