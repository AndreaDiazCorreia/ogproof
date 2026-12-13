// verifyManifest: the checks a browser runs on any reference before using it.

import type { Manifest } from "./manifest.ts";
import type { ProcessingProfile } from "./fingerprints.ts";
import type { TimestampVerificationInput, VerifiedTimestamp } from "./timestamp.ts";

export interface VerificationContext {
  /** Trusted local configuration. Compare full contents, not just ID/version. */
  readonly supportedProfile: ProcessingProfile;
  /** Checks proof binding and chain evidence; absence yields not_checked. */
  readonly verifyTimestamp?: (
    input: TimestampVerificationInput,
  ) => Promise<VerifiedTimestamp>;
}

export interface VerifyManifestInput {
  /** Parsed untrusted data; the ingestion parser must reject duplicate JSON keys. */
  readonly manifest: unknown;
  readonly timestampEvidence?: unknown;
  readonly context: VerificationContext;
}

/**
 * Construct only after verifyManifest succeeds. This is an in-process convention,
 * not an unforgeable TS brand; never deserialize this type as a trust shortcut.
 */
export interface VerifiedReference {
  readonly integrity: "valid";
  readonly manifest: Manifest;
}

export interface ManifestVerification {
  readonly reference: VerifiedReference;
  readonly timestamp: VerifiedTimestamp;
}
