import type { Hash64Hex, Result } from "#contract";
import { areaAverage } from "./area-average.ts";
import type { Raster } from "./area-average.ts";

/**
 * `dhash64-v1` of a single-channel luminance raster: area-resize to 9 x 8, then
 * emit 1 where a sample is strictly greater than its right neighbor. Bits are
 * row-major with the first comparison as the most significant.
 */
export function dHash64(luminance: Raster): Result<Hash64Hex> {
  if (luminance?.channels !== 1) {
    return {
      ok: false,
      error: { code: "invalid_image", message: "dHash needs a single-channel raster." },
    };
  }
  const samples = areaAverage(luminance, 9, 8);
  if (!samples.ok) {
    return samples;
  }
  // Each row of eight comparisons is one byte, so two hex characters.
  let hash = "";
  for (let y = 0; y < 8; y++) {
    let byte = 0;
    for (let x = 0; x < 8; x++) {
      const left = samples.value[y * 9 + x]!;
      const right = samples.value[y * 9 + x + 1]!;
      byte = (byte << 1) | (left > right ? 1 : 0);
    }
    hash += byte.toString(16).padStart(2, "0");
  }
  return { ok: true, value: hash };
}

/** Bits that differ between two 64-bit hashes in hex. */
export function hammingDistance(a: Hash64Hex, b: Hash64Hex): number {
  let bits = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let distance = 0;
  for (; bits > 0n; bits &= bits - 1n) distance++;
  return distance;
}
