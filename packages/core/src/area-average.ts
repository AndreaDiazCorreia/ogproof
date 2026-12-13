import type { Result } from "./contracts.js";

/** Longest accepted side, in pixels, of a source or destination raster. */
export const MAX_DIMENSION = 16_384;
/** Largest accepted pixel count (about 67 MP) of a source or destination raster. */
export const MAX_PIXELS = 2 ** 26;

/** A tightly packed, row-major raster with interleaved 8-bit channels. */
export interface Raster {
  readonly data: Uint8Array | Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  /** Integer in [1, 4]. Each channel is averaged independently. */
  readonly channels: number;
}

export function isValidSize(width: unknown, height: unknown): boolean {
  return (
    isSide(width) && isSide(height) && width * height <= MAX_PIXELS
  );
}

function isSide(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_DIMENSION
  );
}

export function isByteArray(
  value: unknown,
): value is Uint8Array | Uint8ClampedArray {
  // Unlike instanceof, both checks accept arrays from another JavaScript realm.
  if (!ArrayBuffer.isView(value)) {
    return false;
  }
  const tag = Object.prototype.toString.call(value);
  return tag === "[object Uint8Array]" || tag === "[object Uint8ClampedArray]";
}

/**
 * The `area-average-v1` resize: stretch without cropping, weight every source
 * pixel by its overlap with the destination footprint, and round half up.
 * Alpha is not interpreted here; composite before resizing.
 */
export function areaAverage(
  source: Raster,
  width: number,
  height: number,
): Result<Uint8Array> {
  if (typeof source !== "object" || source === null) {
    return invalidRaster();
  }
  const { data, channels } = source;
  if (
    !isValidSize(source.width, source.height) ||
    !isValidSize(width, height) ||
    !Number.isInteger(channels) ||
    channels < 1 ||
    channels > 4 ||
    !isByteArray(data) ||
    data.length !== source.width * source.height * channels
  ) {
    return invalidRaster();
  }

  const stride = source.width * channels;
  return {
    ok: true,
    value: resampleRows(
      (y) => data.subarray(y * stride, (y + 1) * stride),
      source.width,
      source.height,
      channels,
      width,
      height,
    ),
  };
}

function invalidRaster(): Result<never> {
  return {
    ok: false,
    error: {
      code: "invalid_image",
      message: "Invalid raster or destination dimensions for area averaging.",
    },
  };
}

/**
 * Unvalidated core of areaAverage, reading one source row at a time.
 *
 * Coordinates are scaled so that all overlaps are integers: horizontally a source
 * pixel spans `width` units and a destination pixel spans `sourceWidth` units
 * (likewise vertically). Within MAX_PIXELS, the integer sums stay exact.
 *
 * Each needed source row is reduced horizontally once, then accumulated into the
 * destination rows it overlaps. Work can approach sourceHeight * width when one
 * axis shrinks and the other grows. Besides the output (and whatever readRow
 * holds), memory is two buffers of width * channels sums.
 */
export function resampleRows(
  readRow: (y: number) => Uint8Array | Uint8ClampedArray,
  sourceWidth: number,
  sourceHeight: number,
  channels: number,
  width: number,
  height: number,
): Uint8Array {
  const rowLength = width * channels;
  const output = new Uint8Array(rowLength * height);
  const rowSums = new Float64Array(rowLength);
  const sums = new Float64Array(rowLength);
  const totalWeight = sourceWidth * sourceHeight;
  let summedRow = -1;

  const sumRow = (sourceY: number): void => {
    const row = readRow(sourceY);
    rowSums.fill(0);
    for (let x = 0; x < width; x++) {
      const start = x * sourceWidth;
      const end = start + sourceWidth;
      for (let i = Math.floor(start / width); i * width < end; i++) {
        const weight =
          Math.min(end, (i + 1) * width) - Math.max(start, i * width);
        for (let c = 0; c < channels; c++) {
          const target = x * channels + c;
          rowSums[target] = rowSums[target]! + row[i * channels + c]! * weight;
        }
      }
    }
  };

  for (let y = 0; y < height; y++) {
    const start = y * sourceHeight;
    const end = start + sourceHeight;
    sums.fill(0);
    for (let j = Math.floor(start / height); j * height < end; j++) {
      // Consecutive destination rows can share a source row.
      if (j !== summedRow) {
        sumRow(j);
        summedRow = j;
      }
      const weight =
        Math.min(end, (j + 1) * height) - Math.max(start, j * height);
      for (let k = 0; k < rowLength; k++) {
        sums[k] = sums[k]! + rowSums[k]! * weight;
      }
    }
    for (let k = 0; k < rowLength; k++) {
      output[y * rowLength + k] = Math.floor(
        (2 * sums[k]! + totalWeight) / (2 * totalWeight),
      );
    }
  }
  return output;
}
