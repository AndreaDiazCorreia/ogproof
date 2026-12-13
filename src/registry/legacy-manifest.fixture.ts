// Test support only. Builds a manifest the way registrations were signed before
// comparison policy was separated, with the policy inside the signed payload. The
// prefix and id steps are written out here, so a change to the production ones
// cannot silently move the fixture with them.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes } from "@noble/hashes/utils.js";
import type { ComparisonPolicy, FingerprintSet, LocalSigner, Manifest, SignedPayload, UtcTimestamp } from "#contract";
import { encodeBase64Url } from "./encoding.ts";
import { canonicalBytes } from "./jcs.ts";
import { computeMerkleRoot } from "./merkle.ts";

/** The first policy the app signed. */
export const LEGACY_POLICY: ComparisonPolicy = {
  id: "ogproof-comparison",
  version: 1,
  decisionRule: "structure-or-color-v1",
  globalMaxHamming: 12,
  structureMaxHamming: 10,
  meanColorMaxDelta: 12,
  stdColorMaxDelta: 12,
  flatVarianceThreshold: 25,
};

export async function signLegacyManifest(
  { profile, globalHash, tiles }: FingerprintSet,
  signer: LocalSigner,
  policy: ComparisonPolicy = LEGACY_POLICY,
  claimedAt?: UtcTimestamp,
): Promise<Manifest> {
  const payload: SignedPayload = {
    format: "ogproof/v1",
    profile,
    policy,
    globalHash,
    merkleRoot: computeMerkleRoot(tiles),
    signatureAlgorithm: "ML-DSA-44",
    publicKey: signer.publicKey,
    ...(claimedAt === undefined ? {} : { claimedAt }),
  };
  const message = concatBytes(new TextEncoder().encode("ogproof/manifest/v1\n"), canonicalBytes(payload));
  const signature = encodeBase64Url(await signer.sign(message));
  const registrationId = bytesToHex(sha256(canonicalBytes({ payload, signature })));
  return { registrationId, payload, signature, tiles };
}
