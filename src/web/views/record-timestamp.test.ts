import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeRecordTimestamp } from "./index-view.ts";

const online = { hasTimestampProof: true, standalone: false };

describe("describeRecordTimestamp", () => {
  it("shows a confirmed block with its height and UTC time, and what it does not prove", () => {
    const view = describeRecordTimestamp(
      {
        status: "confirmed",
        blockHeight: 900000,
        blockHash: "000000000000000000010538edbfd2d5b809a33dd83f284aeea41c6d0d96968a",
        blockTime: "2025-06-06T05:41:39.000Z",
      },
      online,
    );
    assert.equal(view.state, "confirmed");
    assert.equal(view.label, "Confirmed in Bitcoin block 900000, 2025-06-06 05:41 UTC");
    assert.match(view.note, /existed before that block/);
    assert.match(view.note, /does not show who registered it, when the photo was taken/);
  });

  it("tells pending, checking and rejected proofs apart", () => {
    assert.equal(describeRecordTimestamp({ status: "pending" }, online).state, "pending");
    assert.equal(describeRecordTimestamp("checking", online).state, "checking");
    const rejected = describeRecordTimestamp({ status: "error", message: "Merkle root mismatch at block 5" }, online);
    assert.deepEqual([rejected.state, rejected.note], ["error", "Merkle root mismatch at block 5"]);
  });

  it("never reports an unchecked proof as confirmed", () => {
    const missing = describeRecordTimestamp(
      { status: "not_checked", reason: "no_evidence" },
      { hasTimestampProof: false, standalone: false },
    );
    assert.deepEqual([missing.state, missing.label], ["unchecked", "No timestamp proof"]);
    const offline = describeRecordTimestamp(
      { status: "not_checked", reason: "verification_unavailable" },
      { hasTimestampProof: true, standalone: true },
    );
    assert.equal(offline.state, "unchecked");
    assert.match(offline.note, /standalone file has no network access/);
    const unreachable = describeRecordTimestamp({ status: "not_checked", reason: "verification_unavailable" }, online);
    assert.match(unreachable.note, /no Bitcoin block header could be fetched/);
  });
});

describe("pending wording", () => {
  it("describes only the proof, never current calendar possession or the absence of a block", () => {
    const { label, note } = describeRecordTimestamp({ status: "pending" }, online);
    const text = `${label} ${note}`;
    assert.match(text, /this proof has no Bitcoin attestation/);
    assert.doesNotMatch(text, /calendars have|not yet anchored|no block includes/i);
  });
});
