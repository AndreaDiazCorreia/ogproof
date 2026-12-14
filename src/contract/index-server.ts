// registerManifest and searchManifests: what the untrusted index server accepts and returns.

import type { GridSize, Hash64Hex, Sha256Hex, UtcTimestamp } from "./common.ts";
import type { ProcessingProfile } from "./fingerprints.ts";
import type { ReportedTimestampState } from "./timestamp.ts";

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
