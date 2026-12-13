import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes } from "@noble/hashes/utils.js";
import type { Sha256Hex, TileDescriptor } from "#contract";
import { canonicalBytes } from "./jcs.ts";

const LEAF_PREFIX = Uint8Array.of(0x00);
const NODE_PREFIX = Uint8Array.of(0x01);

export function tileLeafHash(tile: TileDescriptor): Uint8Array {
  return sha256(concatBytes(LEAF_PREFIX, canonicalBytes(tile)));
}

export function merkleNodeHash(left: Uint8Array, right: Uint8Array): Uint8Array {
  return sha256(concatBytes(NODE_PREFIX, left, right));
}

/** Supported grids give 16, 64 or 256 leaves, so the tree needs no padding. */
export function computeMerkleRoot(tiles: readonly TileDescriptor[]): Sha256Hex {
  const count = tiles.length;
  if (count === 0 || (count & (count - 1)) !== 0) {
    throw new RangeError(`Merkle tree needs a power-of-two leaf count, got ${count}`);
  }
  let level = tiles.map(tileLeafHash);
  while (level.length > 1) {
    const next: Uint8Array[] = [];
    for (let index = 0; index < level.length; index += 2) {
      next.push(merkleNodeHash(level[index] as Uint8Array, level[index + 1] as Uint8Array));
    }
    level = next;
  }
  return bytesToHex(level[0] as Uint8Array);
}
