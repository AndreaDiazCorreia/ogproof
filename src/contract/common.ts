// Shared encodings, error codes and the result type used by every operation.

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
