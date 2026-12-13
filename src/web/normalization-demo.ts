import exifr from "exifr";
import type { ProcessingProfile } from "#contract";
import { MAX_DIMENSION, MAX_PIXELS, normalizeImage } from "#engine";
import type { ExifOrientation, NormalizedImage } from "#engine";

const PROFILE: ProcessingProfile = {
  id: "ogproof-image",
  version: 1,
  orientation: "exif-applied",
  colorSpace: "srgb-u8",
  alphaBackground: [255, 255, 255],
  resize: { algorithm: "area-average-v1", width: 512, height: 512, fit: "stretch" },
  luminance: "rec601-integer-v1",
  grid: { size: 8, order: "row-major" },
  globalHashAlgorithm: "dhash64-v1",
  regionalHashAlgorithm: "dhash64-v1",
  colorDescriptor: "rgb-mean-population-std-u8-v1",
};

const SIGNATURES = [
  [0xff, 0xd8, 0xff],
  [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
];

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
    showStatus("idle", "Choose a JPEG or PNG file to start.");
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
  if (typeof createImageBitmap !== "function") {
    throw new DemoError("This browser does not support createImageBitmap. Try a current browser.");
  }
  await checkSignature(file);
  // Let the working state paint before the synchronous part.
  await new Promise((resolve) => setTimeout(resolve, 50));
  const tag = await readOrientation(file);
  if (isStale()) return null;

  const decodeStart = performance.now();
  const bitmap = await decode(file);
  try {
    if (isStale()) return null;
    const { width, height } = bitmap;
    if (width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > MAX_PIXELS) {
      throw new DemoError(
        `Image is ${width} x ${height}. The limit is ${MAX_DIMENSION} pixels per side and ${MAX_PIXELS} pixels in total.`,
      );
    }
    const data = readPixels(bitmap);

    const normalizeStart = performance.now();
    const result = normalizeImage({
      // The browser decoder already oriented the pixels.
      image: { data, width, height, orientation: tag.value, orientationApplied: true },
      profile: PROFILE,
    });
    const end = performance.now();
    if (!result.ok) throw new DemoError(result.error.message);
    return {
      image: result.value,
      width,
      height,
      orientationTag: tag.label,
      decodeMs: normalizeStart - decodeStart,
      normalizeMs: end - normalizeStart,
    };
  } finally {
    bitmap.close();
  }
}

async function checkSignature(file: File): Promise<void> {
  let header: Uint8Array;
  try {
    header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  } catch {
    throw new DemoError("The file could not be read.");
  }
  if (!SIGNATURES.some((signature) => signature.every((byte, i) => header[i] === byte))) {
    throw new DemoError("Unsupported format. Choose a JPEG or PNG file.");
  }
}

/** For display only; the browser decoder is what applies the orientation. */
async function readOrientation(file: File): Promise<{ value: ExifOrientation; label: string }> {
  try {
    const tag = await exifr.orientation(file);
    if (tag === undefined) return { value: 1, label: "None found" };
    if (Number.isInteger(tag) && tag >= 1 && tag <= 8) {
      return { value: tag as ExifOrientation, label: `${tag} (left to the browser decoder)` };
    }
    return { value: 1, label: "Invalid value in file" };
  } catch {
    return { value: 1, label: "Could not be read" };
  }
}

async function decode(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch (error) {
    if (error instanceof TypeError) {
      throw new DemoError("This browser cannot apply image orientation while decoding. Try a current browser.");
    }
    throw new DemoError("The browser could not decode this image. It may be corrupt, unsupported or too large.");
  }
}

function readPixels(bitmap: ImageBitmap): Uint8ClampedArray {
  const { width, height } = bitmap;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext("2d", { colorSpace: "srgb", willReadFrequently: true });
    if (!context) throw new DemoError("This browser could not create a canvas of the image size.");
    // Some browsers silently ignore drawing on oversized canvases.
    context.fillRect(width - 1, height - 1, 1, 1);
    if (context.getImageData(width - 1, height - 1, 1, 1).data[3] !== 255) {
      throw new DemoError("This image is larger than this browser's canvas supports.");
    }
    context.clearRect(width - 1, height - 1, 1, 1);
    context.drawImage(bitmap, 0, 0);
    return context.getImageData(0, 0, width, height, { colorSpace: "srgb" }).data;
  } catch (error) {
    if (error instanceof DemoError) throw error;
    throw new DemoError("The browser could not read the image pixels. It may be too large for this device.");
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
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
