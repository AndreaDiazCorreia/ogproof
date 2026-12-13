// The only configuration this app signs or accepts. Imported bundles cannot change it.
import type { ComparisonPolicy, ProcessingProfile, VerificationContext } from "#contract";
import { supportedProfile } from "#registry";

export const APP_PROFILE: ProcessingProfile = supportedProfile(8);

/**
 * Largest global distance the index search accepts, requested from the server and
 * enforced again here. It is experimental, uncalibrated and not signed, so it can
 * change without registering references again.
 */
export const SEARCH_MAX_HAMMING = 16;

/**
 * Demo calibration, version 2: the regional thresholds were chosen on a small
 * four-photo calibration set with no held-out data (docs/h3-1-calibration.md).
 * They are not a general accuracy claim. Only this policy is supported, so
 * version 1 references must be registered again. globalMaxHamming stays because
 * manifests sign it and must equal this policy. It does not control index
 * search; SEARCH_MAX_HAMMING does.
 */
export const APP_POLICY: ComparisonPolicy = {
  id: "ogproof-comparison",
  version: 2,
  decisionRule: "structure-or-color-v1",
  globalMaxHamming: 12,
  structureMaxHamming: 20,
  meanColorMaxDelta: 4,
  stdColorMaxDelta: 4,
  flatVarianceThreshold: 25,
};

export const APP_CONTEXT: VerificationContext = {
  supportedProfile: APP_PROFILE,
  supportedPolicy: APP_POLICY,
};
