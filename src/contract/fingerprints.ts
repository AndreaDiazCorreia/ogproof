// computeFingerprint: the processing profile and the fingerprints it produces.

import type { GridSize, Hash64Hex, RgbTuple } from "./common.ts";

/** One extraction algorithm with a configurable square grid. */
export interface ProcessingProfile {
  readonly id: "ogproof-image";
  readonly version: 1;
  readonly orientation: "exif-applied";
  readonly colorSpace: "srgb-u8";
  readonly alphaBackground: readonly [255, 255, 255];
  readonly resize: {
    readonly algorithm: "area-average-v1";
    readonly width: 512;
    readonly height: 512;
    readonly fit: "stretch";
  };
  readonly luminance: "rec601-integer-v1";
  readonly grid: {
    readonly size: GridSize;
    readonly order: "row-major";
  };
  readonly globalHashAlgorithm: "dhash64-v1";
  readonly regionalHashAlgorithm: "dhash64-v1";
  readonly colorDescriptor: "rgb-mean-population-std-u8-v1";
}

export interface TileDescriptor {
  /** Row-major index in [0, profile.grid.size ** 2 - 1]. */
  readonly index: number;
  readonly structureHash: Hash64Hex;
  readonly meanRgb: RgbTuple;
  readonly stdRgb: RgbTuple;
  /** Population variance; finite value in [0, 16256.25]. */
  readonly lumaVariance: number;
}

export interface FingerprintSet {
  readonly profile: ProcessingProfile;
  readonly globalHash: Hash64Hex;
  /** Exactly profile.grid.size ** 2 tiles; index equals array position. */
  readonly tiles: readonly TileDescriptor[];
}

/** Device-only input. This is never part of a network request or manifest. */
export interface LocalImage {
  readonly bytes: Uint8Array;
  /** Decoder hint only; validate against the bytes and supported decoder. */
  readonly mediaType?: string;
}

export interface ComputeFingerprintInput {
  readonly image: LocalImage;
  readonly profile: ProcessingProfile;
}
