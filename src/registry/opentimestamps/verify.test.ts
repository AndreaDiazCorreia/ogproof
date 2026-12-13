import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { upgradeOtsProof } from "./calendar.ts";
import { createTimestampVerifier, inspectOtsProof } from "./verify.ts";
import { encodeBase64Url } from "../encoding.ts";
import { bitcoinResponse, CALENDAR_A, DIGEST, fakeFetch, NONCE, pendingProof, reply, tipOf } from "./ots.fixture.ts";

describe("inspectOtsProof", () => {
  it("reports a digest mismatch as an error", async () => {
    const other = sha256(new TextEncoder().encode("another record"));
    assert.equal(inspectOtsProof(await pendingProof(), other).status, "error");
  });

  it("reports malformed and truncated proofs as errors", async () => {
    const proof = await pendingProof();
    assert.equal(inspectOtsProof(new Uint8Array(40)).status, "error");
    assert.equal(inspectOtsProof(proof.slice(0, proof.length - 1)).status, "error");
  });
});

describe("createTimestampVerifier", () => {
  async function confirmedEvidence(): Promise<{ proof: string; merkleRoot: string }> {
    const tip = tipOf(DIGEST, NONCE);
    const result = await upgradeOtsProof(await pendingProof(), {
      calendars: [CALENDAR_A],
      fetch: fakeFetch({ [CALENDAR_A]: () => reply(bitcoinResponse(900_000)) }),
    });
    return { proof: encodeBase64Url(result.proof), merkleRoot: bytesToHex(sha256(tip).reverse()) };
  }

  const input = (proof: string) => ({
    evidence: { format: "opentimestamps" as const, proof },
    expectedDigest: bytesToHex(DIGEST),
  });

  it("confirms when the block header matches the attested merkle root", async () => {
    const { proof, merkleRoot } = await confirmedEvidence();
    const verify = createTimestampVerifier(async () => ({ hash: "AB".repeat(32), merkleRoot, time: 1_700_000_000 }));
    assert.deepEqual(await verify(input(proof)), {
      status: "confirmed",
      blockHeight: 900_000,
      blockHash: "ab".repeat(32),
      blockTime: "2023-11-14T22:13:20.000Z",
    });
  });

  it("rejects a header with a different merkle root", async () => {
    const { proof } = await confirmedEvidence();
    const verify = createTimestampVerifier(async () => ({ hash: "ab".repeat(32), merkleRoot: "00".repeat(32), time: 0 }));
    assert.equal((await verify(input(proof))).status, "error");
  });

  it("reports verification_unavailable when headers cannot be fetched", async () => {
    const { proof } = await confirmedEvidence();
    const verify = createTimestampVerifier(async () => {
      throw new Error("offline");
    });
    assert.deepEqual(await verify(input(proof)), { status: "not_checked", reason: "verification_unavailable" });
  });

  it("passes pending proofs through without a lookup", async () => {
    const proof = encodeBase64Url(await pendingProof());
    const verify = createTimestampVerifier(async () => {
      throw new Error("must not be called");
    });
    assert.deepEqual(await verify(input(proof)), { status: "pending" });
  });
});
