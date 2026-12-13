/**
 * H1.2 shared contract. Types only; runtime validation and implementations follow.
 * Normative encoding, processing, and verification rules: docs/contract.md.
 * String aliases and numeric ranges must be validated at runtime.
 */

/** Exactly 16 lowercase hexadecimal characters, encoding 64 bits. */
export type Hash64Hex = string;
/** Exactly 64 lowercase hexadecimal characters, encoding 32 bytes. */
export type Sha256Hex = string;
/** Canonical base64url, without padding. */
export type Base64Url = string;
/** UTC in the exact form YYYY-MM-DDTHH:mm:ss.sssZ. A format, not a trust claim. */
export type UtcTimestamp = string;
/** Exactly three integer channel values, each in [0, 255]. */
export type RgbTuple = readonly [number, number, number];
/** Number of rows and columns in the square regional grid. */
export type GridSize = 4 | 8 | 16;

export type ErrorCode =
  | "invalid_image"
  | "unsupported_image_format"
  | "invalid_fingerprint"
  | "unsupported_format"
  | "unsupported_profile"
  | "unsupported_policy"
  | "invalid_manifest"
  | "merkle_mismatch"
  | "invalid_signature"
  | "id_mismatch"
  | "signing_failed"
  | "network_error"
  | "registration_rejected"
  | "invalid_response";

export interface ContractError {
  readonly code: ErrorCode;
  readonly message: string;
}

export type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: ContractError };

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

/** Device-only signing capability. No private key or seed enters the wire types. */
export interface LocalSigner {
  readonly algorithm: "ML-DSA-44";
  /** Decodes to the signer's 1,312-byte public key. */
  readonly publicKey: Base64Url;
  /** Pure ML-DSA-44, empty algorithm context; returns 2,420 raw signature bytes. */
  readonly sign: (message: Uint8Array) => Promise<Uint8Array>;
}

export interface SignedPayload {
  readonly format: "ogproof/v1";
  readonly profile: ProcessingProfile;
  /**
   * Historical: only in manifests signed before comparison policy was separated.
   * It stays covered by their signature and ID and is checked for shape, but is
   * never used for comparison. New manifests omit it.
   */
  readonly policy?: ComparisonPolicy;
  readonly globalHash: Hash64Hex;
  readonly merkleRoot: Sha256Hex;
  readonly signatureAlgorithm: "ML-DSA-44";
  readonly publicKey: Base64Url;
  /** Signed device declaration, not trusted evidence of time. */
  readonly claimedAt?: UtcTimestamp;
}

export interface SignedEnvelope {
  readonly payload: SignedPayload;
  readonly signature: Base64Url;
}

export interface Manifest extends SignedEnvelope {
  /** SHA-256 of UTF8(JCS({ payload, signature })); not a photo identifier. */
  readonly registrationId: Sha256Hex;
  /** Committed by payload.merkleRoot; exactly payload.profile.grid.size ** 2 entries. */
  readonly tiles: readonly TileDescriptor[];
}

export interface CreateManifestInput {
  readonly fingerprints: FingerprintSet;
  readonly signer: LocalSigner;
  readonly claimedAt?: UtcTimestamp;
}

/** External evidence: updating this must never change a manifest or its ID. */
export interface TimestampEvidence {
  readonly format: "opentimestamps";
  /** Serialized .ots bytes, encoded as canonical base64url. */
  readonly proof: Base64Url;
}

/** Portable download format, distinct from the immutable manifest it contains. */
export interface ManifestBundle {
  readonly manifest: Manifest;
  readonly timestampEvidence?: TimestampEvidence;
}

/** Advisory server report; never display this as locally verified evidence. */
export type ReportedTimestampState =
  | { readonly status: "pending" }
  | { readonly status: "confirmed" }
  | { readonly status: "error"; readonly message: string };

export interface RegistrationReceipt {
  readonly status: "registered";
  readonly registrationId: Sha256Hex;
  readonly disposition: "created" | "already_exists";
  /** Server metadata, not a trusted timestamp. */
  readonly receivedAt: UtcTimestamp;
  readonly reportedTimestamp: ReportedTimestampState;
}

export interface SearchQuery {
  readonly globalHash: Hash64Hex;
  readonly profileId: ProcessingProfile["id"];
  readonly profileVersion: ProcessingProfile["version"];
  /** Must equal the query fingerprint's profile.grid.size. */
  readonly gridSize: GridSize;
  /** Integer in [0, 64]; the client's local search cutoff. */
  readonly maxDistance: number;
  /** Positive integer, capped at 20 for this API. */
  readonly limit: number;
}

export interface SearchCandidate {
  /** Must pass verifyManifest before being used as a reference. */
  readonly manifest: unknown;
  readonly timestampEvidence?: unknown;
  /** Advisory only. Recompute Hamming distance locally. */
  readonly reportedGlobalDistance: number;
}

export interface SearchResponse {
  readonly candidates: readonly SearchCandidate[];
  /** Server-reported truncation; neither false nor an empty list proves absence. */
  readonly truncated: boolean;
}

/** The result of a local check, not a status copied from the server. */
export type VerifiedTimestamp =
  | { readonly status: "pending" }
  | {
      readonly status: "confirmed";
      readonly blockHeight: number;
      readonly blockHash: Sha256Hex;
      readonly blockTime: UtcTimestamp;
    }
  | { readonly status: "error"; readonly message: string }
  | {
      readonly status: "not_checked";
      readonly reason: "no_evidence" | "verification_unavailable";
    };

export interface TimestampVerificationInput {
  readonly evidence: TimestampEvidence;
  /** Must match the .ots digest: the manifest's decoded registration ID. */
  readonly expectedDigest: Sha256Hex;
}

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
