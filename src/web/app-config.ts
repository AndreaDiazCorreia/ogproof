// The only configuration this app signs or accepts. Imported bundles cannot change it.
import type { ComparisonPolicy, ProcessingProfile, VerificationContext } from "#contract";
import { supportedProfile } from "#registry";

export const APP_PROFILE: ProcessingProfile = supportedProfile(8);

/** Experimental and uncalibrated: the starting thresholds of the H1.5 comparison demo. */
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
