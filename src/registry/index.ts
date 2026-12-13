export { BlockHeaderError, DEFAULT_MINIMUM_DIFFICULTY, verifyBlockHeader } from "./block-header.ts";
export { decodeBase64Url, encodeBase64Url } from "./encoding.ts";
export { canonicalBytes, canonicalize } from "./jcs.ts";
export { createLocalSigner, generateSigningSeed, SIGNING_SEED_LENGTH } from "./keys.ts";
export { parseJsonStrict } from "./json.ts";
export {
  checkManifestIntegrity,
  computeRegistrationId,
  createManifest,
  signatureMessage,
  verifyManifest,
} from "./manifest.ts";
export { computeMerkleRoot, merkleNodeHash, tileLeafHash } from "./merkle.ts";
export {
  createTimestampVerifier,
  DEFAULT_CALENDARS,
  DEFAULT_UPGRADE_CALENDARS,
  inspectOtsProof,
  OtsError,
  parseOtsProof,
  serializeOtsProof,
  stampDigest,
  toReportedTimestampState,
  upgradeOtsProof,
} from "./opentimestamps.ts";
export type {
  BitcoinAttestationInfo,
  BlockHeader,
  BlockHeaderLookup,
  OtsAttestation,
  OtsOperation,
  OtsProof,
  OtsStatus,
  OtsTimestamp,
  StampOptions,
  StampResult,
  UpgradeOptions,
  UpgradeResult,
} from "./opentimestamps.ts";
export { supportedProfile } from "./validation.ts";
