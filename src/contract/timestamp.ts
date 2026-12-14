// Time evidence kept outside the signed bytes, and its local verification.

import type { Base64Url, Sha256Hex, UtcTimestamp } from "./common.ts";

/** External evidence: updating this must never change a manifest or its ID. */
export interface TimestampEvidence {
  readonly format: "opentimestamps";
  /** Serialized .ots bytes, encoded as canonical base64url. */
  readonly proof: Base64Url;
}

/** Advisory server report; never display this as locally verified evidence. */
export type ReportedTimestampState =
  | { readonly status: "pending" }
  | { readonly status: "confirmed" }
  | { readonly status: "error"; readonly message: string };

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
