// createManifest: the signed registration and its portable bundle.

import type { Base64Url, Hash64Hex, Sha256Hex, UtcTimestamp } from "./common.ts";
import type { ComparisonPolicy } from "./comparison.ts";
import type { FingerprintSet, ProcessingProfile, TileDescriptor } from "./fingerprints.ts";
import type { TimestampEvidence } from "./timestamp.ts";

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

/** Portable download format, distinct from the immutable manifest it contains. */
export interface ManifestBundle {
  readonly manifest: Manifest;
  readonly timestampEvidence?: TimestampEvidence;
}
