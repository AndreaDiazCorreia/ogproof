// compareFingerprints: the local comparison policy and per-region results.

import type { FingerprintSet } from "./fingerprints.ts";
import type { VerifiedReference } from "./verification.ts";

/**
 * How stored fingerprints are interpreted. It is local verifier configuration,
 * not part of a registration. Values are calibrated in H3.1; this contract
 * supplies no default thresholds.
 */
export interface ComparisonPolicy {
  readonly id: "ogproof-comparison";
  /** Positive integer; changes to a rule or its thresholds require a new version. */
  readonly version: number;
  readonly decisionRule: "structure-or-color-v1";
  /** Integer in [0, 64]. A candidate passes when distance <= this value. */
  readonly globalMaxHamming: number;
  /** Integer in [0, 64]. A difference requires distance > this value. */
  readonly structureMaxHamming: number;
  /** Finite value in [0, 255], in RGB byte units. */
  readonly meanColorMaxDelta: number;
  /** Finite value in [0, 255], in RGB byte units. */
  readonly stdColorMaxDelta: number;
  /** Finite value in [0, 16256.25], in squared 8-bit luminance units. */
  readonly flatVarianceThreshold: number;
}

export type RegionStatus =
  | "no_difference_detected"
  | "difference_detected"
  | "inconclusive";

export interface NormalizedBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface RegionResult {
  readonly index: number;
  /** Derived from the index, relative to the EXIF-oriented displayed query. */
  readonly box: NormalizedBox;
  readonly structureDistance: number;
  readonly meanColorDistance: number;
  readonly stdColorDistance: number;
  readonly status: RegionStatus;
}

export type VisualStatus =
  | "no_differences_detected"
  | "differences_detected"
  | "inconclusive";

export type ComparisonResult =
  | {
      readonly eligibility: "outside_threshold";
      /** The policy that was applied. */
      readonly policy: ComparisonPolicy;
      readonly globalDistance: number;
      readonly visual: null;
    }
  | {
      /** Approximate candidate eligibility, not proof of common origin. */
      readonly eligibility: "within_threshold";
      /** The policy that was applied. */
      readonly policy: ComparisonPolicy;
      readonly globalDistance: number;
      readonly visual: {
        readonly status: VisualStatus;
        /** Exactly grid.size ** 2 row-major results, including inconclusive regions. */
        readonly regions: readonly RegionResult[];
      };
    };

export interface CompareFingerprintsInput {
  readonly query: FingerprintSet;
  readonly reference: VerifiedReference;
  /** Trusted local policy, applied as given. */
  readonly policy: ComparisonPolicy;
}
