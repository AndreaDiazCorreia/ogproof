import exifr from "exifr";
import type { ErrorCode, LocalImage, OgproofOperations, Result } from "#contract";
import { fingerprintImage, MAX_DIMENSION, MAX_PIXELS, validateProfile } from "#engine";
import type { DecodedImage, ExifOrientation } from "#engine";
import { decodeHeic, isHeic } from "../../image/heic.ts";

/** Each signature part is the bytes expected at an offset. All parts must match. */
const FORMATS: readonly {
  readonly mediaType: string;
  readonly signature: readonly (readonly [number, readonly number[]])[];
}[] = [
  { mediaType: "image/jpeg", signature: [[0, [0xff, 0xd8, 0xff]]] },
  { mediaType: "image/png", signature: [[0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]]] },
  {
    mediaType: "image/webp",
    // "RIFF", a size, then "WEBP". RIFF alone is also WAV, AVI and others.
    signature: [
      [0, [0x52, 0x49, 0x46, 0x46]],
      [8, [0x57, 0x45, 0x42, 0x50]],
    ],
  },
];

export interface DecodedSource {
  /** Upright pixels, ready for the engine. */
  readonly image: DecodedImage;
  /** The file's EXIF orientation tag, described for display. */
  readonly orientationTag: string;
  readonly jpegWithoutIcc?: boolean;
}

/** The contract's computeFingerprint operation on encoded JPEG, PNG, still WebP or HEIC bytes. */
export const computeFingerprint: OgproofOperations["computeFingerprint"] = async (input) => {
  const profile = validateProfile(input?.profile);
  if (!profile.ok) return profile;
  const decoded = await decodeImage(input.image);
  if (!decoded.ok) return decoded;
  try {
    return fingerprintImage({ image: decoded.value.image, profile: profile.value });
  } catch {
    return failure("invalid_image", "The image could not be processed. It may be too large for this device.");
  }
};

/** Decodes to upright sRGB RGBA. The media type hint is ignored in favor of the bytes. */
export async function decodeImage(source: LocalImage): Promise<Result<DecodedSource>> {
  const bytes = source?.bytes;
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
    return failure("invalid_image", "Image bytes are missing or empty.");
  }
  if (isHeic(bytes)) {
    const decoded = await decodeHeic(bytes);
    return decoded.ok
      ? { ok: true, value: { image: decoded.value, orientationTag: "Applied by the HEIC decoder" } }
      : decoded;
  }
  const format = FORMATS.find(({ signature }) =>
    signature.every(([offset, part]) => part.every((byte, i) => bytes[offset + i] === byte)),
  );
  if (!format) {
    return failure("unsupported_image_format", "Unsupported format. Choose a JPEG, PNG, WebP or HEIC file.");
  }
  const isWebp = format.mediaType === "image/webp";
  if (isWebp) {
    const container = checkWebp(bytes);
    if (!container.ok) return container;
  }
  if (typeof createImageBitmap !== "function") {
    return failure(
      "unsupported_image_format",
      "This browser does not support createImageBitmap. Try a current browser.",
    );
  }

  let bitmap: ImageBitmap | undefined;
  try {
    const blob = new Blob([new Uint8Array(bytes)], { type: format.mediaType });
    // exifr cannot read WebP.
    const tag = isWebp
      ? { value: 1 as const, label: "Not read for WebP (left to the browser decoder)" }
      : await readOrientation(blob);
    try {
      bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
    } catch (error) {
      return error instanceof TypeError
        ? failure(
            "unsupported_image_format",
            "This browser cannot apply image orientation while decoding. Try a current browser.",
          )
        : failure(
            "invalid_image",
            "The browser could not decode this image. It may be corrupt, unsupported or too large.",
          );
    }
    const { width, height } = bitmap;
    if (width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > MAX_PIXELS) {
      return failure(
        "invalid_image",
        `Image is ${width} x ${height}. The limit is ${MAX_DIMENSION} pixels per side and ${MAX_PIXELS} pixels in total.`,
      );
    }
    const data = readPixels(bitmap);
    if (!data.ok) return data;
    return {
      ok: true,
      value: {
        // The browser decoder already oriented the pixels.
        image: { data: data.value, width, height, orientation: tag.value, orientationApplied: true },
        orientationTag: tag.label,
        jpegWithoutIcc: format.mediaType === "image/jpeg" && !hasIccMarker(bytes),
      },
    };
  } catch {
    return failure(
      "invalid_image",
      "The browser could not read the image pixels. It may be too large for this device.",
    );
  } finally {
    bitmap?.close();
  }
}

function hasIccMarker(bytes: Uint8Array): boolean {
  for (let offset = bytes.indexOf(0x49); offset >= 0; offset = bytes.indexOf(0x49, offset + 1)) {
    if (
      bytes[offset - 4] === 0xff &&
      bytes[offset - 3] === 0xe2 &&
      String.fromCharCode(...bytes.subarray(offset, offset + 12)) === "ICC_PROFILE\0"
    ) return true;
  }
  return false;
}

function failure(code: ErrorCode, message: string): Result<never> {
  return { ok: false, error: { code, message } };
}

/**
 * Walks the top-level RIFF chunks without looking inside pixel data. Rejects
 * animations, which would otherwise be reduced to one frame without notice.
 */
function checkWebp(bytes: Uint8Array): Result<null> {
  const corrupt = () => failure("invalid_image", "This WebP file is truncated or corrupt.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12) return corrupt();
  // The RIFF size counts everything after itself. Bytes past it are ignored.
  const end = 8 + view.getUint32(4, true);
  if (end < 12 || end > bytes.length || end % 2 !== 0) return corrupt();

  let animated = false;
  let hasImage = false;
  let offset = 12;
  while (offset < end) {
    if (offset + 8 > end) return corrupt();
    const type = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const size = view.getUint32(offset + 4, true);
    const data = offset + 8;
    if (data + size + (size % 2) > end) return corrupt();
    if (type === "VP8X") {
      if (size < 10) return corrupt();
      animated ||= (bytes[data]! & 0x02) !== 0;
    }
    animated ||= type === "ANIM" || type === "ANMF";
    hasImage ||= type === "VP8 " || type === "VP8L";
    // Chunks are padded to an even length.
    offset = data + size + (size % 2);
  }
  if (animated) {
    return failure("unsupported_image_format", "Animated WebP is not supported. Choose a still image.");
  }
  return hasImage ? { ok: true, value: null } : corrupt();
}

/** For information only; the browser decoder is what applies the orientation. */
async function readOrientation(blob: Blob): Promise<{ value: ExifOrientation; label: string }> {
  try {
    const tag = await exifr.orientation(blob);
    if (tag === undefined) return { value: 1, label: "None found" };
    if (Number.isInteger(tag) && tag >= 1 && tag <= 8) {
      return { value: tag as ExifOrientation, label: `${tag} (left to the browser decoder)` };
    }
    return { value: 1, label: "Invalid value in file" };
  } catch {
    return { value: 1, label: "Could not be read" };
  }
}

function readPixels(bitmap: ImageBitmap): Result<Uint8ClampedArray> {
  const { width, height } = bitmap;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext("2d", { colorSpace: "srgb", willReadFrequently: true });
    if (!context) {
      return failure("invalid_image", "This browser could not create a canvas of the image size.");
    }
    // Some browsers silently ignore drawing on oversized canvases.
    context.fillRect(width - 1, height - 1, 1, 1);
    if (context.getImageData(width - 1, height - 1, 1, 1).data[3] !== 255) {
      return failure("invalid_image", "This image is larger than this browser's canvas supports.");
    }
    context.clearRect(width - 1, height - 1, 1, 1);
    context.drawImage(bitmap, 0, 0);
    return { ok: true, value: context.getImageData(0, 0, width, height, { colorSpace: "srgb" }).data };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
