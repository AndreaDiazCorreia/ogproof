import type { ErrorCode, FingerprintSet, GridSize, TileDescriptor, VerificationContext } from "#contract";
import { computeMerkleRoot, decodeBase64Url, encodeBase64Url, supportedProfile } from "#registry";
import { LEGACY_POLICY } from "./legacy-manifest.ts";

function hash64(seed: number): string {
  return ((seed * 0x9e3779b1) >>> 0).toString(16).padStart(8, "0") + (seed * 7919).toString(16).padStart(8, "0");
}

export function fingerprints(size: GridSize = 8): FingerprintSet {
  const tiles: TileDescriptor[] = Array.from({ length: size * size }, (_, index) => ({
    index,
    structureHash: hash64(index + 1),
    meanRgb: [index % 256, (index * 3) % 256, (index * 7) % 256],
    stdRgb: [index % 40, 5, 9],
    lumaVariance: index * 1.25,
  }));
  return { profile: supportedProfile(size), globalHash: "0123456789abcdef", tiles };
}

export function flipHexBit(hex: string): string {
  const last = Number.parseInt(hex.slice(-1), 16) ^ 1;
  return hex.slice(0, -1) + last.toString(16);
}

type TamperCase = [string, (manifest: Record<string, any>) => void, ErrorCode, Partial<VerificationContext>?];

export const TAMPER_CASES: TamperCase[] = [
  ["one bit of a regional fingerprint", (m) => (m.tiles[5].structureHash = flipHexBit(m.tiles[5].structureHash)), "merkle_mismatch"],
  ["a mean color descriptor", (m) => (m.tiles[9].meanRgb[1] ^= 1), "merkle_mismatch"],
  ["a std color descriptor", (m) => (m.tiles[9].stdRgb[2] ^= 1), "merkle_mismatch"],
  ["a luma variance", (m) => (m.tiles[3].lumaVariance += 0.25), "merkle_mismatch"],
  ["one bit of the global fingerprint", (m) => (m.payload.globalHash = flipHexBit(m.payload.globalHash)), "invalid_signature"],
  ["the merkle root", (m) => (m.payload.merkleRoot = computeMerkleRoot(m.tiles.map((t: TileDescriptor) => ({ ...t, lumaVariance: 0 })))), "merkle_mismatch"],
  ["claimedAt", (m) => (m.payload.claimedAt = "2026-12-13T16:30:00.001Z"), "invalid_signature"],
  ["the signature", (m) => {
    const bytes = decodeBase64Url(m.signature) as Uint8Array;
    bytes[100] = (bytes[100] as number) ^ 1;
    m.signature = encodeBase64Url(bytes);
  }, "invalid_signature"],
  ["the registration id", (m) => (m.registrationId = flipHexBit(m.registrationId)), "id_mismatch"],
  ["a profile parameter", (m) => (m.payload.profile.resize.width = 513), "unsupported_profile"],
  ["a policy added after signing", (m) => (m.payload.policy = { ...LEGACY_POLICY }), "invalid_signature"],
  ["a tile and its recomputed root", (m) => {
    m.tiles[5].structureHash = flipHexBit(m.tiles[5].structureHash);
    m.payload.merkleRoot = computeMerkleRoot(m.tiles);
  }, "invalid_signature"],
  ["a supported grid and its recomputed root", (m) => {
    m.payload.profile = supportedProfile(4);
    m.tiles = m.tiles.slice(0, 16);
    m.payload.merkleRoot = computeMerkleRoot(m.tiles);
  }, "invalid_signature", { supportedProfile: supportedProfile(4) }],
];
