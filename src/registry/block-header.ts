import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import type { BlockHeader } from "./opentimestamps/verify.ts";

export const BLOCK_HEADER_HEX_LENGTH = 160;

/** Difficulty 1 target, from the Bitcoin genesis block. */
const MAX_TARGET = 0xffffn << 208n;

/**
 * Reached by mainnet in 2017. A header with less work could be produced cheaply, so a
 * header source would not need the network's cooperation to fake a confirmation.
 */
export const DEFAULT_MINIMUM_DIFFICULTY = 1_000_000_000_000n;

export class BlockHeaderError extends Error {
  override name = "BlockHeaderError";
}

/**
 * Parses an 80-byte header given as hex and checks that it hashes to expectedHash with
 * enough proof of work. Binds the merkle root and time to the block hash, so the source
 * of the header only has to be trusted for which block sits at a height.
 */
export function verifyBlockHeader(
  headerHex: string,
  expectedHash: string,
  minimumDifficulty: bigint = DEFAULT_MINIMUM_DIFFICULTY,
): BlockHeader {
  if (headerHex.length !== BLOCK_HEADER_HEX_LENGTH || !/^[0-9a-f]+$/i.test(headerHex)) {
    throw new BlockHeaderError("Block header is not 80 bytes of hex");
  }
  const bytes = hexToBytes(headerHex.toLowerCase());
  const hash = bytesToHex(sha256(sha256(bytes)).reverse());
  if (hash !== expectedHash.toLowerCase()) {
    throw new BlockHeaderError(`Block header hashes to ${hash}, not ${expectedHash}`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bits = view.getUint32(72, true);
  const exponent = bits >>> 24;
  const mantissa = BigInt(bits & 0x007fffff);
  if (bits & 0x00800000 || mantissa === 0n) throw new BlockHeaderError("Invalid difficulty target");
  const target = exponent <= 3 ? mantissa >> BigInt(8 * (3 - exponent)) : mantissa << BigInt(8 * (exponent - 3));
  if (BigInt(`0x${hash}`) > target) throw new BlockHeaderError("Block hash does not meet its target");
  if (target > MAX_TARGET / minimumDifficulty) {
    throw new BlockHeaderError("Block header has too little proof of work");
  }

  return {
    hash,
    merkleRoot: bytesToHex(bytes.slice(36, 68).reverse()),
    time: view.getUint32(68, true),
  };
}
