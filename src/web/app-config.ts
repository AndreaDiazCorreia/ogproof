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
 * Experimental and uncalibrated: the starting thresholds of the H1.5 comparison demo.
 * globalMaxHamming stays because existing manifests sign it and must equal this
 * policy. It does not control index search; SEARCH_MAX_HAMMING does.
 */
export const APP_POLICY: ComparisonPolicy = {
  id: "ogproof-comparison",
  version: 1,
  decisionRule: "structure-or-color-v1",
  globalMaxHamming: 12,
  structureMaxHamming: 10,
  meanColorMaxDelta: 12,
  stdColorMaxDelta: 12,
  flatVarianceThreshold: 25,
};

export const APP_CONTEXT: VerificationContext = {
  supportedProfile: APP_PROFILE,
  supportedPolicy: APP_POLICY,
};
