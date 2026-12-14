/**
 * Shared contract for the six operations. Types only; runtime validation and
 * implementations live in the other modules. Normative encoding, processing and
 * verification rules: docs/contract.md. String aliases and numeric ranges must
 * be validated at runtime.
 */
import type { Result } from "./common.ts";
import type { ComparisonResult, CompareFingerprintsInput } from "./comparison.ts";
import type { ComputeFingerprintInput, FingerprintSet } from "./fingerprints.ts";
import type { RegistrationReceipt, SearchQuery, SearchResponse } from "./index-server.ts";
import type { CreateManifestInput, Manifest } from "./manifest.ts";
import type { ManifestVerification, VerifyManifestInput } from "./verification.ts";

export type * from "./common.ts";
export type * from "./comparison.ts";
export type * from "./fingerprints.ts";
export type * from "./index-server.ts";
export type * from "./manifest.ts";
export type * from "./timestamp.ts";
export type * from "./verification.ts";

/** Ports implemented in separate modules; no central class is required. */
export interface OgproofOperations {
  readonly computeFingerprint: (
    input: ComputeFingerprintInput,
  ) => Promise<Result<FingerprintSet>>;
  readonly createManifest: (
    input: CreateManifestInput,
  ) => Promise<Result<Manifest>>;
  readonly registerManifest: (
    manifest: Manifest,
  ) => Promise<Result<RegistrationReceipt>>;
  readonly searchManifests: (
    query: SearchQuery,
  ) => Promise<Result<SearchResponse>>;
  readonly verifyManifest: (
    input: VerifyManifestInput,
  ) => Promise<Result<ManifestVerification>>;
  readonly compareFingerprints: (
    input: CompareFingerprintsInput,
  ) => Result<ComparisonResult>;
}
