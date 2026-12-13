// The app's local configuration. Imported bundles and index records cannot change it.
import type { ComparisonPolicy, ProcessingProfile, VerificationContext } from "#contract";
import { supportedProfile } from "#registry";

export const APP_PROFILE: ProcessingProfile = supportedProfile(8);

/**
 * Default global distance limit for index searches, requested from the server and
 * enforced again here. The H3.1 calibration used it unchanged. It is not signed, so it can
 * change without registering references again.
 */
export const SEARCH_MAX_HAMMING = 16;
export const EXPANDED_SEARCH_MAX_HAMMING = 21;
export type SearchCutoff = typeof SEARCH_MAX_HAMMING | typeof EXPANDED_SEARCH_MAX_HAMMING;

/**
 * Demo calibration, version 2: the regional thresholds were chosen on a small
 * four-photo calibration set with no held-out data (docs/h3-1-calibration.md).
 * They are not a general accuracy claim. The policy is applied on this device
 * to every verified reference and is not signed, so changing it needs no new
 * registration; give changed values a new version. globalMaxHamming does not
 * control index search; SEARCH_MAX_HAMMING does.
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
};
