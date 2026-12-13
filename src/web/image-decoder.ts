// Browser decoder adapter. Orientation, color conversion and alpha handling are
// the browser's, so results are not guaranteed to match other decoders.
import exifr from "exifr";
import type { ErrorCode, LocalImage, OgproofOperations, Result } from "#contract";
import { fingerprintImage, MAX_DIMENSION, MAX_PIXELS, validateProfile } from "#engine";
import type { DecodedImage, ExifOrientation } from "#engine";

const FORMATS = [
  { mediaType: "image/jpeg", signature: [0xff, 0xd8, 0xff] },
  { mediaType: "image/png", signature: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
];

export interface DecodedSource {
  /** Upright pixels, ready for the engine. */
  readonly image: DecodedImage;
  /** The file's EXIF orientation tag, described for display. */
  readonly orientationTag: string;
}

/** The contract's computeFingerprint operation on encoded JPEG or PNG bytes. */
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
  const format = FORMATS.find(({ signature }) => signature.every((byte, i) => bytes[i] === byte));
  if (!format) {
    return failure("unsupported_image_format", "Unsupported format. Choose a JPEG or PNG file.");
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
    const tag = await readOrientation(blob);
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

function failure(code: ErrorCode, message: string): Result<never> {
  return { ok: false, error: { code, message } };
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
