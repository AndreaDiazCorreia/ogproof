import type { FingerprintSet } from "#contract";
import { APP_PROFILE } from "../../src/web/config/app-config.ts";

export const bundleFingerprints: FingerprintSet = {
  profile: APP_PROFILE,
  globalHash: "0123456789abcdef",
  tiles: Array.from({ length: 64 }, (_, index) => ({
    index,
    structureHash: "00000000000000ff",
    meanRgb: [10, 20, 30],
    stdRgb: [4, 5, 6],
    lumaVariance: 100,
  })),
};

export function fingerprints(bits: number, red = 0): FingerprintSet {
  return {
    profile: APP_PROFILE,
    globalHash: ((1n << BigInt(bits)) - 1n).toString(16).padStart(16, "0"),
    tiles: Array.from({ length: 64 }, (_, index) => ({
      index,
      structureHash: "0000000000000000",
      meanRgb: [index === 0 ? red : 0, 0, 0],
      stdRgb: [0, 0, 0],
      lumaVariance: 100,
    })),
  };
}
