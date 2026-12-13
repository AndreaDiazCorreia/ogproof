import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { BlockHeaderError, verifyBlockHeader } from "./block-header.ts";

const BLOCK_900000 = {
  hash: "000000000000000000010538edbfd2d5b809a33dd83f284aeea41c6d0d96968a",
  header:
    "00a0ab20247d4d9f582f9750344cdf62c46d81d046be960340960100000000000000000070f96945530651135839d8adc3f40e595118ec74c7ad81a3d17bb022e554fb0c937f4268743702177ad05f92",
  merkleRoot: "0cfb54e522b07bd1a381adc774ec1851590ef4c3add83958135106534569f970",
  time: 1749188499,
};

const GENESIS = {
  hash: "000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f",
  header:
    "0100000000000000000000000000000000000000000000000000000000000000000000003ba3edfd7a7b12b27ac72c3e67768f617fc81bc3888a51323a9fb8aa4b1e5e4a29ab5f49ffff001d1dac2b7c",
};

function flipHexDigit(hex: string, index: number): string {
  const digit = hex[index] === "0" ? "1" : "0";
  return `${hex.slice(0, index)}${digit}${hex.slice(index + 1)}`;
}

describe("verifyBlockHeader", () => {
  it("returns the hash, display-order merkle root and time of a mainnet header", () => {
    assert.deepEqual(verifyBlockHeader(BLOCK_900000.header, BLOCK_900000.hash), {
      hash: BLOCK_900000.hash,
      merkleRoot: BLOCK_900000.merkleRoot,
      time: BLOCK_900000.time,
    });
  });

  it("accepts upper-case input", () => {
    const header = verifyBlockHeader(BLOCK_900000.header.toUpperCase(), BLOCK_900000.hash.toUpperCase());
    assert.equal(header.hash, BLOCK_900000.hash);
  });

  it("rejects a header that does not hash to the expected block", () => {
    assert.throws(() => verifyBlockHeader(BLOCK_900000.header, GENESIS.hash), BlockHeaderError);
  });

  it("rejects any change to the merkle root or time", () => {
    for (const index of [80, 136]) {
      const altered = flipHexDigit(BLOCK_900000.header, index);
      assert.throws(() => verifyBlockHeader(altered, BLOCK_900000.hash), BlockHeaderError);
    }
  });

  it("rejects valid headers with too little proof of work", () => {
    assert.throws(() => verifyBlockHeader(GENESIS.header, GENESIS.hash), /too little proof of work/);
    assert.equal(verifyBlockHeader(GENESIS.header, GENESIS.hash, 1n).time, 1231006505);
  });

  it("rejects a hash above the header's own target", () => {
    const harderBits = `${GENESIS.header.slice(0, 144)}ffff0018${GENESIS.header.slice(152)}`;
    const ownHash = bytesToHex(sha256(sha256(hexToBytes(harderBits))).reverse());
    assert.throws(() => verifyBlockHeader(harderBits, ownHash, 1n), /does not meet its target/);
  });

  it("rejects input that is not 80 bytes of hex", () => {
    assert.throws(() => verifyBlockHeader(BLOCK_900000.header.slice(2), BLOCK_900000.hash), BlockHeaderError);
    assert.throws(() => verifyBlockHeader(`${BLOCK_900000.header.slice(2)}zz`, BLOCK_900000.hash), BlockHeaderError);
  });
});
