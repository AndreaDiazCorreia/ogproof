import assert from "node:assert/strict";
import { test } from "node:test";
import { ripemd160, sha1 } from "@noble/hashes/legacy.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { concatBytes, hexToBytes } from "@noble/hashes/utils.js";
import { emptyTimestamp, mergeTimestamp, OtsError, parseOtsProof, parseTimestamp, serializeOtsProof } from "./format.ts";
import { CALENDAR_A, CALENDAR_B, DIGEST, pendingResponse, varbytes, varuint } from "./ots.fixture.ts";

const pending = pendingResponse(CALENDAR_A);
const prepend = (value: number) => Uint8Array.of(0xf1, 1, value);
const append = (value: number) => Uint8Array.of(0xf0, 1, value);

test("a detached proof replays the ordered operations and round-trips every branch", () => {
  const path = concatBytes(prepend(7), append(9), Uint8Array.of(0x02, 0x03, 0x67, 0x08));
  const bytes = concatBytes(Uint8Array.of(0xff), pending, path, pendingResponse(CALENDAR_B));
  const timestamp = parseTimestamp(bytes, DIGEST);
  const serialized = serializeOtsProof({ digest: DIGEST, timestamp });
  const parsed = parseOtsProof(serialized);
  assert.deepEqual(parsed, { digest: DIGEST, timestamp });
  assert.deepEqual(serializeOtsProof(parsed), serialized);

  let node = parsed.timestamp;
  for (const kind of ["prepend", "append", "sha1", "ripemd160", "keccak256", "sha256"]) {
    assert.equal(node.branches.length, 1);
    assert.equal(node.branches[0]!.op.kind, kind);
    node = node.branches[0]!.child;
  }
  const input = concatBytes(Uint8Array.of(7), DIGEST, Uint8Array.of(9));
  assert.deepEqual(node.msg, sha256(keccak_256(ripemd160(sha1(input)))));
  assert.deepEqual(node.attestations, [{ kind: "pending", uri: CALENDAR_B }]);
});

test("merging keeps distinct paths, combines a shared prefix and ignores duplicate attestations", () => {
  const target = parseTimestamp(concatBytes(append(1), pending), DIGEST);
  const other = parseTimestamp(concatBytes(append(1), pendingResponse(CALENDAR_B)), DIGEST);
  assert.equal(mergeTimestamp(target, other), true);
  assert.equal(mergeTimestamp(target, other), false);
  assert.deepEqual(target.branches[0]!.child.attestations, [
    { kind: "pending", uri: CALENDAR_A },
    { kind: "pending", uri: CALENDAR_B },
  ]);
  for (const op of [append(2), prepend(1)]) {
    assert.ok(mergeTimestamp(target, parseTimestamp(concatBytes(op, pending), DIGEST)));
  }
  assert.equal(target.branches.length, 3);
  assert.throws(() => mergeTimestamp(target, emptyTimestamp(new Uint8Array(32))), /different messages/);
});

test("unknown attestations survive serialization and are deduplicated by both tag and payload", () => {
  const unknown = (value: number) =>
    parseTimestamp(concatBytes(hexToBytes("000102030405060708"), varbytes(Uint8Array.of(value))), DIGEST);
  const timestamp = unknown(1);
  assert.equal(mergeTimestamp(timestamp, unknown(1)), false);
  assert.equal(mergeTimestamp(timestamp, unknown(2)), true);
  assert.equal(timestamp.attestations.length, 2);
  assert.deepEqual(parseOtsProof(serializeOtsProof({ digest: DIGEST, timestamp })).timestamp, timestamp);
});

test("calendar trees enforce depth, operation size and attestation boundaries", () => {
  const hashes = (count: number) => new Uint8Array(count).fill(0x08);
  const extend = (count: number) => concatBytes(Uint8Array.of(0xf0), varbytes(new Uint8Array(count)), pending);
  assert.doesNotThrow(() => parseTimestamp(concatBytes(hashes(256), pending), DIGEST));
  assert.equal(parseTimestamp(extend(4096 - DIGEST.length), DIGEST).branches[0]!.child.msg.length, 4096);
  for (const [bytes, reason] of [
    [concatBytes(hashes(257), pending), /nested too deeply/],
    [extend(4097 - DIGEST.length), /result too long/],
    [Uint8Array.of(0xf0, 0), /Empty operation/],
    [Uint8Array.of(0xfe), /Unsupported operation/],
    [concatBytes(Uint8Array.of(0xf1), new Uint8Array(9).fill(0x80)), /Varuint too large/],
    [concatBytes(new Uint8Array(9), varuint(8193)), /longer than 8192/],
    [pendingResponse("a".repeat(1001)), /longer than 1000/],
    [pendingResponse("invalid calendar"), /Invalid calendar URI/],
    [concatBytes(Uint8Array.of(0xff), pending), /Unexpected end/],
  ] as const) {
    assert.throws(() => parseTimestamp(bytes, DIGEST), reason);
  }
});

test("serialization rejects incomplete proofs and invalid block heights", () => {
  const timestamp = emptyTimestamp(DIGEST);
  assert.throws(() => serializeOtsProof({ digest: DIGEST, timestamp }), OtsError);
  assert.throws(() => serializeOtsProof({ digest: DIGEST.slice(1), timestamp }), /Digest/);
  for (const height of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    timestamp.attestations[0] = { kind: "bitcoin", height };
    assert.throws(() => serializeOtsProof({ digest: DIGEST, timestamp }), /Invalid varuint/);
  }
});
