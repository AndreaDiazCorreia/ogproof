import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes } from "@noble/hashes/utils.js";
import { stampDigest, upgradeOtsProof } from "./calendar.ts";
import { OtsError, parseOtsProof, serializeOtsProof } from "./format.ts";
import { inspectOtsProof } from "./verify.ts";
import { bitcoinResponse, CALENDAR_A, CALENDAR_B, DIGEST, fakeFetch, NONCE, pendingProof, pendingResponse, reply, tipOf } from "./ots.fixture.ts";
import type { FakeCall } from "./ots.fixture.ts";

describe("stampDigest", () => {
  it("builds a pending proof bound to the digest and round-trips byte for byte", async () => {
    const proof = await pendingProof();
    assert.deepEqual(inspectOtsProof(proof, DIGEST), { status: "pending", calendars: [CALENDAR_A] });
    assert.deepEqual(serializeOtsProof(parseOtsProof(proof)), proof);
  });

  it("submits the nonced tip, not the digest", async () => {
    const calls: FakeCall[] = [];
    let body: Uint8Array | undefined;
    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method ?? "GET" });
      body = new Uint8Array(init?.body as Uint8Array);
      return reply(pendingResponse(CALENDAR_A));
    }) as typeof fetch;
    await stampDigest(DIGEST, { calendars: [CALENDAR_A], nonce: NONCE, fetch: fetchFn });
    assert.deepEqual(calls, [{ url: `${CALENDAR_A}/digest`, method: "POST" }]);
    assert.equal(bytesToHex(body ?? new Uint8Array()), bytesToHex(tipOf(DIGEST, NONCE)));
  });

  it("merges every calendar that answers and reports the rest", async () => {
    const result = await stampDigest(DIGEST, {
      calendars: [CALENDAR_A, CALENDAR_B, "https://down.example"],
      nonce: NONCE,
      fetch: fakeFetch({
        [CALENDAR_A]: () => reply(pendingResponse(CALENDAR_A)),
        [CALENDAR_B]: () => reply(pendingResponse(CALENDAR_B)),
        "https://down.example": () => new Response(null, { status: 503 }),
      }),
    });
    assert.deepEqual(result.accepted, [CALENDAR_A, CALENDAR_B]);
    assert.deepEqual(result.rejected, [{ calendar: "https://down.example", message: "HTTP 503" }]);
    assert.deepEqual(inspectOtsProof(result.proof), { status: "pending", calendars: [CALENDAR_A, CALENDAR_B] });
    assert.deepEqual(serializeOtsProof(parseOtsProof(result.proof)), result.proof);
  });

  it("fails when no calendar accepts the digest", async () => {
    await assert.rejects(
      stampDigest(DIGEST, {
        calendars: [CALENDAR_A],
        fetch: fakeFetch({ [CALENDAR_A]: () => new Response(null, { status: 500 }) }),
      }),
      OtsError,
    );
  });

  it("rejects a calendar response with trailing bytes", async () => {
    await assert.rejects(
      stampDigest(DIGEST, {
        calendars: [CALENDAR_A],
        fetch: fakeFetch({
          [CALENDAR_A]: () => reply(concatBytes(pendingResponse(CALENDAR_A), Uint8Array.of(0))),
        }),
      }),
      /Trailing bytes/,
    );
  });
});

describe("upgradeOtsProof", () => {
  it("adds the Bitcoin attestation the calendar returns", async () => {
    const tip = tipOf(DIGEST, NONCE);
    const result = await upgradeOtsProof(await pendingProof(), {
      calendars: [CALENDAR_A],
      fetch: fakeFetch({
        [`${CALENDAR_A}/timestamp/${bytesToHex(tip)}`]: () => reply(bitcoinResponse(900_000)),
      }),
    });
    assert.equal(result.changed, true);
    const merkleRoot = bytesToHex(sha256(tip).reverse());
    assert.deepEqual(inspectOtsProof(result.proof, DIGEST), {
      status: "confirmed",
      bitcoin: [{ height: 900_000, merkleRoot }],
    });
  });

  it("keeps the proof unchanged while the calendar has nothing yet", async () => {
    const proof = await pendingProof();
    const result = await upgradeOtsProof(proof, { calendars: [CALENDAR_A], fetch: fakeFetch({}) });
    assert.equal(result.changed, false);
    assert.deepEqual(result.proof, proof);
  });

  it("never contacts a calendar outside the allow list", async () => {
    const calls: FakeCall[] = [];
    await upgradeOtsProof(await pendingProof(), { calendars: [CALENDAR_B], fetch: fakeFetch({}, calls) });
    assert.deepEqual(calls, []);
  });
});
