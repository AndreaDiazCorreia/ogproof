import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import type { LocalSigner } from "#contract";
import { encodeBase64Url } from "./encoding.ts";

export const SIGNING_SEED_LENGTH = 32;

/** The seed is the device's private key material: store it locally, never send it. */
export function generateSigningSeed(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(SIGNING_SEED_LENGTH));
}

export function createLocalSigner(seed: Uint8Array): LocalSigner {
  if (seed.length !== SIGNING_SEED_LENGTH) {
    throw new RangeError(`Signing seed must be ${SIGNING_SEED_LENGTH} bytes`);
  }
  const { publicKey, secretKey } = ml_dsa44.keygen(seed);
  return {
    algorithm: "ML-DSA-44",
    publicKey: encodeBase64Url(publicKey),
    sign: async (message) => ml_dsa44.sign(message, secretKey),
  };
}
