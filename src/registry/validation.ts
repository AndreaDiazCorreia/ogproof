import type {
  ComparisonPolicy,
  ErrorCode,
  FingerprintSet,
  GridSize,
  Manifest,
  ProcessingProfile,
  RgbTuple,
  SignedPayload,
  TileDescriptor,
  UtcTimestamp,
} from "#contract";
import { decodeBase64Url } from "./encoding.ts";
import { canonicalize } from "./jcs.ts";

export const ML_DSA_44_PUBLIC_KEY_LENGTH = 1312;
export const ML_DSA_44_SIGNATURE_LENGTH = 2420;
const MAX_LUMA_VARIANCE = 16256.25;
const HASH64_PATTERN = /^[0-9a-f]{16}$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const UTC_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export class ContractViolation extends Error {
  override name = "ContractViolation";
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

type Fields = Record<string, unknown>;

function isPlainObject(value: unknown): value is Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function readFields(
  value: unknown,
  what: string,
  code: ErrorCode,
  required: readonly string[],
  optional: readonly string[] = [],
): Fields {
  if (!isPlainObject(value)) throw new ContractViolation(code, `${what} must be an object`);
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) {
      throw new ContractViolation(code, `${what} has unexpected field "${key}"`);
    }
    if (value[key] === undefined || value[key] === null) {
      throw new ContractViolation(code, `${what}.${key} must be omitted instead of null or undefined`);
    }
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) throw new ContractViolation(code, `${what} is missing "${key}"`);
  }
  return value;
}

function isIntegerIn(value: unknown, min: number, max: number): value is number {
  return Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max;
}

function isFiniteIn(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

export function isGridSize(value: unknown): value is GridSize {
  return value === 4 || value === 8 || value === 16;
}

export function supportedProfile(size: GridSize): ProcessingProfile {
  return {
    id: "ogproof-image",
    version: 1,
    orientation: "exif-applied",
    colorSpace: "srgb-u8",
    alphaBackground: [255, 255, 255],
    resize: { algorithm: "area-average-v1", width: 512, height: 512, fit: "stretch" },
    luminance: "rec601-integer-v1",
    grid: { size, order: "row-major" },
    globalHashAlgorithm: "dhash64-v1",
    regionalHashAlgorithm: "dhash64-v1",
    colorDescriptor: "rgb-mean-population-std-u8-v1",
  };
}

function sameJson(a: unknown, b: unknown): boolean {
  try {
    return canonicalize(a) === canonicalize(b);
  } catch {
    return false;
  }
}

export function readProfile(value: unknown): ProcessingProfile {
  const size = isPlainObject(value) && isPlainObject(value.grid) ? value.grid.size : undefined;
  if (!isGridSize(size)) {
    throw new ContractViolation("unsupported_profile", "Profile grid size must be 4, 8 or 16");
  }
  const expected = supportedProfile(size);
  if (!sameJson(value, expected)) {
    throw new ContractViolation("unsupported_profile", "Profile is not the supported ogproof-image v1 configuration");
  }
  return expected;
}

export function readPolicy(value: unknown): ComparisonPolicy {
  const code = "unsupported_policy";
  const fields = readFields(value, "policy", code, [
    "id",
    "version",
    "decisionRule",
    "globalMaxHamming",
    "structureMaxHamming",
    "meanColorMaxDelta",
    "stdColorMaxDelta",
    "flatVarianceThreshold",
  ]);
  if (fields.id !== "ogproof-comparison") throw new ContractViolation(code, "Unknown policy id");
  if (!isIntegerIn(fields.version, 1, Number.MAX_SAFE_INTEGER)) {
    throw new ContractViolation(code, "Policy version must be a positive integer");
  }
  if (fields.decisionRule !== "structure-or-color-v1") throw new ContractViolation(code, "Unknown decision rule");
  if (!isIntegerIn(fields.globalMaxHamming, 0, 64) || !isIntegerIn(fields.structureMaxHamming, 0, 64)) {
    throw new ContractViolation(code, "Hamming thresholds must be integers in [0, 64]");
  }
  if (!isFiniteIn(fields.meanColorMaxDelta, 0, 255) || !isFiniteIn(fields.stdColorMaxDelta, 0, 255)) {
    throw new ContractViolation(code, "Color thresholds must be finite values in [0, 255]");
  }
  if (!isFiniteIn(fields.flatVarianceThreshold, 0, MAX_LUMA_VARIANCE)) {
    throw new ContractViolation(code, `Flat variance threshold must be in [0, ${MAX_LUMA_VARIANCE}]`);
  }
  return {
    id: fields.id,
    version: fields.version,
    decisionRule: fields.decisionRule,
    globalMaxHamming: fields.globalMaxHamming,
    structureMaxHamming: fields.structureMaxHamming,
    meanColorMaxDelta: fields.meanColorMaxDelta,
    stdColorMaxDelta: fields.stdColorMaxDelta,
    flatVarianceThreshold: fields.flatVarianceThreshold,
  };
}

function readRgb(value: unknown, what: string, code: ErrorCode): RgbTuple {
  if (
    !Array.isArray(value) ||
    value.length !== 3 ||
    ![0, 1, 2].every((index) => isIntegerIn(value[index], 0, 255))
  ) {
    throw new ContractViolation(code, `${what} must be three integers in [0, 255]`);
  }
  const [red, green, blue] = value as [number, number, number];
  return [red, green, blue];
}

function readTile(value: unknown, position: number, code: ErrorCode): TileDescriptor {
  const what = `tiles[${position}]`;
  const fields = readFields(value, what, code, ["index", "structureHash", "meanRgb", "stdRgb", "lumaVariance"]);
  if (fields.index !== position) throw new ContractViolation(code, `${what}.index must equal its position`);
  if (typeof fields.structureHash !== "string" || !HASH64_PATTERN.test(fields.structureHash)) {
    throw new ContractViolation(code, `${what}.structureHash must be 16 lowercase hex characters`);
  }
  if (!isFiniteIn(fields.lumaVariance, 0, MAX_LUMA_VARIANCE)) {
    throw new ContractViolation(code, `${what}.lumaVariance must be in [0, ${MAX_LUMA_VARIANCE}]`);
  }
  return {
    index: position,
    structureHash: fields.structureHash,
    meanRgb: readRgb(fields.meanRgb, `${what}.meanRgb`, code),
    stdRgb: readRgb(fields.stdRgb, `${what}.stdRgb`, code),
    lumaVariance: fields.lumaVariance,
  };
}

export function readTiles(value: unknown, size: GridSize, code: ErrorCode): TileDescriptor[] {
  const expected = size * size;
  if (!Array.isArray(value) || value.length !== expected) {
    throw new ContractViolation(code, `Expected exactly ${expected} tiles`);
  }
  return Array.from(value, (tile: unknown, position) => readTile(tile, position, code));
}

function readHash64(value: unknown, what: string, code: ErrorCode): string {
  if (typeof value !== "string" || !HASH64_PATTERN.test(value)) {
    throw new ContractViolation(code, `${what} must be 16 lowercase hex characters`);
  }
  return value;
}

export function readFingerprintSet(value: unknown): FingerprintSet {
  const code = "invalid_fingerprint";
  const fields = readFields(value, "fingerprints", code, ["profile", "globalHash", "tiles"]);
  const profile = readProfile(fields.profile);
  return {
    profile,
    globalHash: readHash64(fields.globalHash, "globalHash", code),
    tiles: readTiles(fields.tiles, profile.grid.size, code),
  };
}

export function readClaimedAt(value: unknown, code: ErrorCode): UtcTimestamp {
  if (typeof value !== "string" || !UTC_PATTERN.test(value)) {
    throw new ContractViolation(code, "claimedAt must use YYYY-MM-DDTHH:mm:ss.sssZ");
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== value) {
    throw new ContractViolation(code, "claimedAt is not a valid UTC time");
  }
  return value;
}

export function readPublicKey(value: unknown, code: ErrorCode): { text: string; bytes: Uint8Array } {
  const bytes = typeof value === "string" ? decodeBase64Url(value) : null;
  if (bytes === null || bytes.length !== ML_DSA_44_PUBLIC_KEY_LENGTH) {
    throw new ContractViolation(code, `Public key must be ${ML_DSA_44_PUBLIC_KEY_LENGTH} bytes of canonical base64url`);
  }
  return { text: value as string, bytes };
}

export function readSignature(value: unknown, code: ErrorCode): { text: string; bytes: Uint8Array } {
  const bytes = typeof value === "string" ? decodeBase64Url(value) : null;
  if (bytes === null || bytes.length !== ML_DSA_44_SIGNATURE_LENGTH) {
    throw new ContractViolation(code, `Signature must be ${ML_DSA_44_SIGNATURE_LENGTH} bytes of canonical base64url`);
  }
  return { text: value as string, bytes };
}

export function readPayload(value: unknown): SignedPayload {
  const code = "invalid_manifest";
  const fields = readFields(
    value,
    "payload",
    code,
    ["format", "profile", "globalHash", "merkleRoot", "signatureAlgorithm", "publicKey"],
    // "policy" is historical: kept so that older signed payloads keep their exact bytes.
    ["policy", "claimedAt"],
  );
  if (fields.format !== "ogproof/v1") throw new ContractViolation("unsupported_format", "Unsupported manifest format");
  if (fields.signatureAlgorithm !== "ML-DSA-44") {
    throw new ContractViolation("unsupported_format", "Unsupported signature algorithm");
  }
  if (typeof fields.merkleRoot !== "string" || !SHA256_PATTERN.test(fields.merkleRoot)) {
    throw new ContractViolation(code, "merkleRoot must be 64 lowercase hex characters");
  }
  const payload: SignedPayload = {
    format: fields.format,
    profile: readProfile(fields.profile),
    ...("policy" in fields ? { policy: readPolicy(fields.policy) } : {}),
    globalHash: readHash64(fields.globalHash, "globalHash", code),
    merkleRoot: fields.merkleRoot,
    signatureAlgorithm: fields.signatureAlgorithm,
    publicKey: readPublicKey(fields.publicKey, code).text,
  };
  return "claimedAt" in fields ? { ...payload, claimedAt: readClaimedAt(fields.claimedAt, code) } : payload;
}

export function readManifest(value: unknown): Manifest {
  const code = "invalid_manifest";
  const fields = readFields(value, "manifest", code, ["registrationId", "payload", "signature", "tiles"]);
  if (typeof fields.registrationId !== "string" || !SHA256_PATTERN.test(fields.registrationId)) {
    throw new ContractViolation(code, "registrationId must be 64 lowercase hex characters");
  }
  const payload = readPayload(fields.payload);
  return {
    registrationId: fields.registrationId,
    payload,
    signature: readSignature(fields.signature, code).text,
    tiles: readTiles(fields.tiles, payload.profile.grid.size, code),
  };
}
