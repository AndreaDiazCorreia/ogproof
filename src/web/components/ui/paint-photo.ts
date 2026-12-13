import type { DecodedImage } from "#engine";

const MAX_DISPLAY_SIDE = 1600;

/** Draws the upright photo, scaled down when large, and returns the drawn size. */
export function paintPhoto(target: HTMLCanvasElement, image: DecodedImage): { width: number; height: number } {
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
  return { width: target.width, height: target.height };
}

export function clearPhoto(target: HTMLCanvasElement): void {
  target.width = 0;
  target.height = 0;
}

function context(target: HTMLCanvasElement): CanvasRenderingContext2D {
  const found = target.getContext("2d", { colorSpace: "srgb" });
  if (!found) throw new Error("This browser could not create a canvas of the image size.");
  return found;
}
