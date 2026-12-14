import exifr from "exifr";
import jpeg from "jpeg-js";
import pngjs from "pngjs";
import type { ErrorCode, Result } from "#contract";
import { MAX_DIMENSION, MAX_PIXELS } from "#engine";
import type { DecodedImage, ExifOrientation } from "#engine";
import { displayP3ToSrgb, readIccProfile } from "../image/color.ts";
import { decodeHeic, isHeic } from "../image/heic.ts";

export const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_DECODER_MEMORY_MB = 1024;

export interface NodeDecodedImage {
  /** HEIC pixels are already upright. JPEG and PNG orientation is applied in the engine. */
  readonly image: DecodedImage;
  readonly format: "jpeg" | "png" | "heic";
  readonly warnings: readonly string[];
}

interface Inspection {
  readonly width: number;
  readonly height: number;
  readonly warnings: string[];
  /** TIFF bytes of a PNG eXIf chunk. */
  readonly exif?: Uint8Array;
  readonly hasIcc?: boolean;
}

class DecodeFailure extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export async function decodeImageBytes(bytes: Uint8Array): Promise<Result<NodeDecodedImage>> {
  try {
    if (bytes.length > MAX_FILE_BYTES) throw invalid(`File exceeds ${MAX_FILE_BYTES} bytes.`);
    if (isHeic(bytes)) {
      const result = await decodeHeic(bytes);
      return result.ok ? { ok: true, value: { image: result.value, format: "heic", warnings: [] } } : result;
    }
    const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const format = detectFormat(buffer);
    const info = format === "png" ? inspectPng(buffer) : inspectJpeg(buffer);
    const { width, height, warnings } = info;
    if (
      width < 1 ||
      height < 1 ||
      width > MAX_DIMENSION ||
      height > MAX_DIMENSION ||
      width * height > MAX_PIXELS
    ) {
      throw invalid(
        `Image is ${width} x ${height}. The limit is ${MAX_DIMENSION} pixels per side and ${MAX_PIXELS} pixels in total.`,
      );
    }

    const exifSource = format === "jpeg" ? buffer : info.exif;
    if (exifSource) await rejectExifColorSpace(exifSource, warnings);
    const orientation = exifSource ? await readOrientation(exifSource, warnings) : 1;
    const profile = info.hasIcc ? await readIccProfile(bytes) : undefined;
    if (info.hasIcc && profile !== "Display P3" && !/^sRGB\b/i.test(profile ?? "")) {
      throw unsupportedColor("JPEG ICC profile");
    }
    const decoded = decodePixels(format, buffer);
    if (profile === "Display P3") displayP3ToSrgb(decoded.data);
    if (decoded.width !== width || decoded.height !== height) {
      throw invalid("Decoded dimensions do not match the file header.");
    }
    return {
      ok: true,
      value: {
        image: { data: decoded.data, width, height, orientation, orientationApplied: false },
        format,
        warnings,
      },
    };
  } catch (error) {
    const code = error instanceof DecodeFailure ? error.code : "invalid_image";
    const message = error instanceof Error ? error.message : "The image could not be decoded.";
    return { ok: false, error: { code, message } };
  }
}

function detectFormat(buffer: Buffer): "jpeg" | "png" {
  if (PNG_SIGNATURE.every((byte, i) => buffer[i] === byte)) return "png";
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpeg";
  throw new DecodeFailure("unsupported_image_format", "Only JPEG, PNG and still HEIC files are supported.");
}

function decodePixels(format: "jpeg" | "png", buffer: Buffer) {
  try {
    return format === "png"
      ? pngjs.PNG.sync.read(buffer)
      : jpeg.decode(buffer, {
          useTArray: true,
          formatAsRGBA: true,
          tolerantDecoding: false,
          maxResolutionInMP: MAX_PIXELS / 1e6,
          maxMemoryUsageInMB: MAX_DECODER_MEMORY_MB,
        });
  } catch (error) {
    throw invalid(`Corrupt or unsupported ${format.toUpperCase()}: ${(error as Error).message}`);
  }
}

async function readOrientation(source: Uint8Array, warnings: string[]): Promise<ExifOrientation> {
  let tag: unknown;
  try {
    tag = await exifr.orientation(source);
  } catch {
    warnings.push("EXIF could not be read; orientation 1 was assumed.");
    return 1;
  }
  if (tag === undefined) return 1;
  if (typeof tag === "number" && Number.isInteger(tag) && tag >= 1 && tag <= 8) {
    return tag as ExifOrientation;
  }
  warnings.push("Invalid EXIF orientation value; orientation 1 was assumed.");
  return 1;
}

/** Adobe RGB can be declared in EXIF alone, without an ICC profile. */
async function rejectExifColorSpace(source: Uint8Array, warnings: string[]): Promise<void> {
  let tags: { ColorSpace?: unknown; InteropIndex?: unknown } | undefined;
  try {
    tags = await exifr.parse(source, {
      ifd0: {},
      exif: true,
      interop: true,
      translateValues: false,
    });
  } catch {
    warnings.push("EXIF color space could not be read; sRGB was assumed.");
    return;
  }
  if (tags?.ColorSpace === 2 || tags?.InteropIndex === "R03") {
    throw unsupportedColor("EXIF declares Adobe RGB");
  }
}

/** Bounds the header before pngjs allocates and rejects variants it cannot bound. */
function inspectPng(buffer: Buffer): Inspection {
  let width = 0;
  let height = 0;
  let exif: Uint8Array | undefined;
  const color: string[] = [];
  let declaresSrgb = false;
  let offset = PNG_SIGNATURE.length;
  for (let first = true; ; first = false) {
    if (offset + 12 > buffer.length) throw invalid("Truncated PNG.");
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("latin1", offset + 4, offset + 8);
    const start = offset + 8;
    if (start + length + 4 > buffer.length) throw invalid("Truncated PNG chunk.");
    if (first !== (type === "IHDR")) throw invalid("PNG must contain exactly one leading IHDR.");
    if (type === "IHDR") {
      if (length !== 13) throw invalid("Malformed PNG header.");
      width = buffer.readUInt32BE(start);
      height = buffer.readUInt32BE(start + 4);
      const depth = buffer[start + 8]!;
      if (![1, 2, 4, 8].includes(depth)) throw unsupported("Only PNG bit depths up to 8 are supported.");
      if (buffer[start + 12] !== 0) throw unsupported("Interlaced PNG is not supported.");
    } else if (type === "acTL") {
      throw unsupported("Animated PNG is not supported.");
    } else if (type === "eXIf") {
      exif = buffer.subarray(start, start + length);
    } else if (type === "iCCP" || type === "cICP") {
      throw unsupportedColor(`PNG ${type} chunk`);
    } else if (type === "sRGB") {
      if (length !== 1 || buffer[start]! > 3) throw invalid("Malformed PNG sRGB chunk.");
      declaresSrgb = true;
    } else if (type === "gAMA" || type === "cHRM") {
      color.push(type);
    } else if (type === "IEND") {
      break;
    }
    offset = start + length + 4;
  }
  // The PNG specification has sRGB override gAMA and cHRM, so the samples need no conversion.
  if (color.length > 0 && !declaresSrgb) {
    throw unsupportedColor(`PNG ${color.join(" and ")} without an sRGB chunk`);
  }
  return { width, height, warnings: [], ...(exif && { exif }) };
}

/** Reads markers up to the first scan. */
function inspectJpeg(buffer: Buffer): Inspection {
  const warnings: string[] = [];
  let size: { width: number; height: number } | undefined;
  let components: number[] = [];
  let hasIcc = false;
  let adobeTransform: number | undefined;
  let offset = 2;
  for (;;) {
    if (buffer[offset] !== 0xff) throw invalid("Malformed JPEG marker structure.");
    while (buffer[offset + 1] === 0xff) offset++;
    const marker = buffer[offset + 1];
    if (marker === undefined || offset + 4 > buffer.length) throw invalid("Truncated JPEG.");
    const length = buffer.readUInt16BE(offset + 2);
    const start = offset + 4;
    const end = offset + 2 + length;
    if (length < 2 || end > buffer.length) throw invalid("Truncated JPEG segment.");
    if (marker === 0xda) {
      // Entropy data escapes 0xff, so a missing end marker means truncation.
      if (buffer.indexOf(Buffer.from([0xff, 0xd9]), end) < 0) throw invalid("Truncated JPEG: no end marker.");
      break;
    }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (marker > 0xc2) throw unsupported("Only baseline, extended and progressive Huffman JPEG are supported.");
      if (size) throw unsupported("Multi-frame JPEG is not supported.");
      if (length < 8 || buffer[start] !== 8) throw unsupported("Only 8-bit JPEG is supported.");
      const count = buffer[start + 5]!;
      if (length !== 8 + 3 * count) throw invalid("Malformed JPEG frame header.");
      if (count !== 1 && count !== 3) throw unsupported("Only grayscale and three-component JPEG are supported (no CMYK).");
      size = { height: buffer.readUInt16BE(start + 1), width: buffer.readUInt16BE(start + 3) };
      components = Array.from({ length: count }, (_, i) => buffer[start + 6 + 3 * i]!);
    } else if (marker === 0xe2 && buffer.toString("latin1", start, start + 11) === "ICC_PROFILE") {
      if (hasIcc || length < 144 || buffer[start + 12] !== 1 || buffer[start + 13] !== 1) {
        throw unsupportedColor("Malformed or split JPEG ICC profile");
      }
      hasIcc = true;
    } else if (marker === 0xee && length >= 14 && buffer.toString("latin1", start, start + 5) === "Adobe") {
      adobeTransform = buffer[start + 11];
    }
    offset = end;
  }
  if (!size) throw invalid("JPEG has no frame header.");
  // jpeg-js would convert RGB-coded files as if they were YCbCr.
  if (components.length === 3 && (adobeTransform === 0 || String.fromCharCode(...components) === "RGB")) {
    throw unsupported("RGB-coded JPEG is not supported.");
  }
  return { ...size, warnings, hasIcc };
}

function invalid(message: string): DecodeFailure {
  return new DecodeFailure("invalid_image", message);
}

function unsupported(message: string): DecodeFailure {
  return new DecodeFailure("unsupported_image_format", message);
}

function unsupportedColor(found: string): DecodeFailure {
  return unsupported(
    `Unsupported color metadata: ${found}. Use an sRGB export.`,
  );
}
