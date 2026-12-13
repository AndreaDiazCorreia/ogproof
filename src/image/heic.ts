import type { MainModule, heif_image_handle } from "libheif-js/libheif-wasm/libheif.js";
import type { Result } from "#contract";
import { MAX_DIMENSION, MAX_PIXELS } from "#engine";
import type { DecodedImage } from "#engine";
import { displayP3ToSrgb } from "./color.ts";
import { heicColorSpace } from "./heic-color.ts";

export function isHeic(bytes: Uint8Array): boolean {
  if (bytes.length < 16) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = view.getUint32(0);
  const brand = (i: number) => String.fromCharCode(...bytes.subarray(i, i + 4));
  if (brand(4) !== "ftyp" || size < 16 || size > bytes.length || size % 4 !== 0) return false;
  const major = brand(8);
  if (major === "heic" || major === "heix") return true;
  if (major !== "mif1") return false;
  for (let i = 16; i < size; i += 4) {
    if (brand(i) === "heic" || brand(i) === "heix") return true;
  }
  return false;
}

interface Plane {
  readonly data: Uint8Array;
  readonly stride: number;
}

async function loadDecoder() {
  try {
    const { default: init } = await import("libheif-js/libheif-wasm/libheif-bundle.mjs");
    return init();
  } catch (cause) {
    decoder = undefined;
    throw new Error("Unable to load the local HEIC decoder. Check WebAssembly support and reload.", { cause });
  }
}

let decoder: ReturnType<typeof loadDecoder> | undefined;

async function readPixels(lib: MainModule, handle: heif_image_handle): Promise<DecodedImage> {
  const width = lib.heif_image_handle_get_width(handle);
  const height = lib.heif_image_handle_get_height(handle);
  if (width < 1 || height < 1 || width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > MAX_PIXELS) {
    throw new Error("HEIC dimensions exceed the supported range.");
  }
  const decoded = await lib.heif_js_decode_image2(
    handle,
    lib.heif_colorspace.heif_colorspace_RGB,
    lib.heif_chroma.heif_chroma_interleaved_RGBA,
  );
  if (!decoded?.image) throw new Error("Could not decode HEIC pixels.");
  try {
    const plane: Plane = decoded.channels[0];
    const row = width * 4;
    if (
      decoded.width !== width || decoded.height !== height ||
      plane.stride < row || plane.data.length < (height - 1) * plane.stride + row
    ) {
      throw new Error("Invalid HEIC pixel layout.");
    }
    const data = new Uint8ClampedArray(row * height);
    for (let y = 0; y < height; y++) {
      data.set(plane.data.subarray(y * plane.stride, y * plane.stride + row), y * row);
    }
    // libheif applies the container rotation and mirror transforms during decoding.
    return { data, width, height, orientation: 1, orientationApplied: true };
  } finally {
    lib.heif_image_release(decoded.image);
  }
}

async function decodePrimary(lib: MainModule, bytes: Uint8Array): Promise<Result<DecodedImage>> {
  const context = lib.heif_context_alloc();
  if (!context) throw new Error("HEIC decoder could not allocate memory.");
  try {
    const read = lib.heif_context_read_from_memory(context, bytes);
    if (read.code !== lib.heif_error_code.heif_error_Ok) throw new Error("Invalid HEIC container.");
    if (lib.heif_context_get_number_of_top_level_images(context) !== 1) {
      return { ok: false, error: { code: "unsupported_image_format", message: "Choose a single still HEIC image." } };
    }
    const space = await heicColorSpace(bytes);
    if (space === "unsupported") {
      return { ok: false, error: { code: "unsupported_image_format", message: "Unsupported HEIC color profile." } };
    }
    const handle = lib.heif_js_context_get_primary_image_handle(context);
    if (!handle || handle.code) throw new Error("Missing HEIC primary image.");
    try {
      const image = await readPixels(lib, handle);
      if (space === "p3") displayP3ToSrgb(image.data);
      return { ok: true, value: image };
    } finally {
      lib.heif_image_handle_release(handle);
    }
  } finally {
    lib.heif_context_free(context);
  }
}

export async function decodeHeic(bytes: Uint8Array): Promise<Result<DecodedImage>> {
  if (bytes.length > 32 * 1024 * 1024) {
    return { ok: false, error: { code: "invalid_image", message: "HEIC files must be at most 32 MiB." } };
  }
  try {
    decoder ??= loadDecoder();
    return await decodePrimary(await decoder, bytes);
  } catch (error) {
    const message = error instanceof Error ? error.message : "HEIC decoding failed.";
    return { ok: false, error: { code: "invalid_image", message } };
  }
}
