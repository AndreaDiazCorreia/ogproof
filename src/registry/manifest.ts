import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes } from "@noble/hashes/utils.js";
import type {
  ContractError,
  CreateManifestInput,
  Manifest,
  ManifestVerification,
  Result,
  SignedEnvelope,
  SignedPayload,
  Sha256Hex,
  VerificationContext,
  VerifiedTimestamp,
  VerifyManifestInput,
} from "#contract";
import { decodeBase64Url, encodeBase64Url } from "./encoding.ts";
import { canonicalBytes, canonicalize } from "./jcs.ts";
import { computeMerkleRoot } from "./merkle.ts";
import {
  ContractViolation,
  ML_DSA_44_SIGNATURE_LENGTH,
  readClaimedAt,
  readFingerprintSet,
  readManifest,
  readPolicy,
  readPublicKey,
  readSignature,
} from "./validation.ts";

const SIGNATURE_PREFIX = new TextEncoder().encode("ogproof/manifest/v1\n");

export function signatureMessage(payload: SignedPayload): Uint8Array {
  return concatBytes(SIGNATURE_PREFIX, canonicalBytes(payload));
}

export function computeRegistrationId(envelope: SignedEnvelope): Sha256Hex {
  return bytesToHex(sha256(canonicalBytes({ payload: envelope.payload, signature: envelope.signature })));
}

function failure<T>(code: ContractError["code"], message: string): Result<T> {
  return { ok: false, error: { code, message } };
}

function toFailure<T>(error: unknown): Result<T> {
  if (error instanceof ContractViolation) return failure(error.code, error.message);
  throw error;
}

/** Builds and signs a manifest. Persist the result and reuse it for every retry. */
export async function createManifest(input: CreateManifestInput): Promise<Result<Manifest>> {
  let payload: SignedPayload;
  let publicKey: Uint8Array;
  let tiles: Manifest["tiles"];
  try {
    const fingerprints = readFingerprintSet(input.fingerprints);
    const policy = readPolicy(input.policy);
    if (input.signer.algorithm !== "ML-DSA-44") {
      return failure("signing_failed", "Signer must use ML-DSA-44");
    }
    const key = readPublicKey(input.signer.publicKey, "signing_failed");
    publicKey = key.bytes;
    tiles = fingerprints.tiles;
    payload = {
      format: "ogproof/v1",
      profile: fingerprints.profile,
      policy,
      globalHash: fingerprints.globalHash,
      merkleRoot: computeMerkleRoot(tiles),
      signatureAlgorithm: "ML-DSA-44",
      publicKey: key.text,
      ...(input.claimedAt === undefined ? {} : { claimedAt: readClaimedAt(input.claimedAt, "invalid_manifest") }),
    };
  } catch (error) {
    return toFailure(error);
  }

  const message = signatureMessage(payload);
  let signatureBytes: Uint8Array;
  try {
    signatureBytes = await input.signer.sign(message);
  } catch (error) {
    return failure("signing_failed", `Signer failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (signatureBytes.length !== ML_DSA_44_SIGNATURE_LENGTH || !ml_dsa44.verify(signatureBytes, message, publicKey)) {
    return failure("signing_failed", "Signature does not verify against the signer's public key");
  }

  const signature = encodeBase64Url(signatureBytes);
  return {
    ok: true,
    value: { registrationId: computeRegistrationId({ payload, signature }), payload, signature, tiles },
  };
}

function sameJson(a: unknown, b: unknown): boolean {
  return canonicalize(a) === canonicalize(b);
}

async function checkTimestamp(
  evidence: unknown,
  registrationId: Sha256Hex,
  context: VerificationContext,
): Promise<VerifiedTimestamp> {
  if (evidence === undefined) return { status: "not_checked", reason: "no_evidence" };
  const fields =
    typeof evidence === "object" && evidence !== null && !Array.isArray(evidence)
      ? (evidence as Record<string, unknown>)
      : {};
  const proof = fields.proof;
  if (
    Object.keys(fields).length !== 2 ||
    fields.format !== "opentimestamps" ||
    typeof proof !== "string" ||
    (decodeBase64Url(proof)?.length ?? 0) === 0
  ) {
    return { status: "error", message: "Malformed timestamp evidence" };
  }
  if (!context.verifyTimestamp) return { status: "not_checked", reason: "verification_unavailable" };
  try {
    return await context.verifyTimestamp({
      evidence: { format: "opentimestamps", proof },
      expectedDigest: registrationId,
    });
  } catch {
    return { status: "not_checked", reason: "verification_unavailable" };
  }
}

function checkIntegrity(manifest: Manifest): ContractError | null {
  if (computeMerkleRoot(manifest.tiles) !== manifest.payload.merkleRoot) {
    return { code: "merkle_mismatch", message: "Tiles do not match the signed Merkle root" };
  }
  const publicKey = readPublicKey(manifest.payload.publicKey, "invalid_manifest").bytes;
  const signature = readSignature(manifest.signature, "invalid_manifest").bytes;
  if (!ml_dsa44.verify(signature, signatureMessage(manifest.payload), publicKey)) {
    return { code: "invalid_signature", message: "Signature does not verify" };
  }
  if (computeRegistrationId(manifest) !== manifest.registrationId) {
    return { code: "id_mismatch", message: "registrationId does not match the signed envelope" };
  }
  return null;
}

/**
 * Structure, Merkle root, signature and id, for any supported profile and any valid
 * policy. For the index server; clients use verifyManifest with their trusted context.
 */
export function checkManifestIntegrity(value: unknown): Result<Manifest> {
  let manifest: Manifest;
  try {
    manifest = readManifest(value);
  } catch (error) {
    return toFailure(error);
  }
  const error = checkIntegrity(manifest);
  return error ? { ok: false, error } : { ok: true, value: manifest };
}

/** Verifies untrusted manifest data. Integrity and timestamp are reported separately. */
export async function verifyManifest(input: VerifyManifestInput): Promise<Result<ManifestVerification>> {
  let manifest: Manifest;
  try {
    manifest = readManifest(input.manifest);
  } catch (error) {
    return toFailure(error);
  }
  const { payload } = manifest;
  if (!sameJson(payload.profile, input.context.supportedProfile)) {
    return failure("unsupported_profile", "Manifest profile differs from the locally supported profile");
  }
  if (!sameJson(payload.policy, input.context.supportedPolicy)) {
    return failure("unsupported_policy", "Manifest policy differs from the locally supported policy");
  }
  const integrityError = checkIntegrity(manifest);
  if (integrityError) return { ok: false, error: integrityError };
  const timestamp = await checkTimestamp(input.timestampEvidence, manifest.registrationId, input.context);
  return { ok: true, value: { reference: { integrity: "valid", manifest }, timestamp } };
}
