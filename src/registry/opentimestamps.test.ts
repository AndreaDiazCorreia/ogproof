import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";
import {
  createTimestampVerifier,
  inspectOtsProof,
  OtsError,
  parseOtsProof,
  serializeOtsProof,
  stampDigest,
  upgradeOtsProof,
} from "./opentimestamps.ts";
import { decodeBase64Url, encodeBase64Url } from "./encoding.ts";

const DIGEST = sha256(new TextEncoder().encode("ogproof test record"));
const NONCE = new Uint8Array(16).fill(7);
const CALENDAR_A = "https://a.example";
const CALENDAR_B = "https://b.example";

function varuint(value: number): Uint8Array {
  const out: number[] = [];
  let rest = value;
  while (rest >= 0x80) {
    out.push((rest % 0x80) | 0x80);
    rest = Math.floor(rest / 0x80);
  }
  out.push(rest);
  return Uint8Array.from(out);
}

function varbytes(bytes: Uint8Array): Uint8Array {
  return concatBytes(varuint(bytes.length), bytes);
}

function pendingResponse(uri: string): Uint8Array {
  const payload = varbytes(new TextEncoder().encode(uri));
  return concatBytes(Uint8Array.of(0x00), hexToBytes("83dfe30d2ef90c8e"), varbytes(payload));
}

function bitcoinResponse(height: number): Uint8Array {
  const attestation = concatBytes(
    Uint8Array.of(0x00),
    hexToBytes("0588960d73d71901"),
    varbytes(varuint(height)),
  );
  return concatBytes(Uint8Array.of(0x08), attestation);
}

function reply(bytes: Uint8Array): Response {
  return new Response(new Uint8Array(bytes));
}

interface FakeCall {
  readonly url: string;
  readonly method: string;
}

function fakeFetch(routes: Record<string, () => Response>, calls: FakeCall[] = []): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET" });
    const route = Object.entries(routes).find(([prefix]) => url.startsWith(prefix));
    if (!route) return new Response(null, { status: 404 });
    return route[1]();
  }) as typeof fetch;
}

function tipOf(digest: Uint8Array, nonce: Uint8Array): Uint8Array {
  return sha256(concatBytes(digest, nonce));
}

async function pendingProof(): Promise<Uint8Array> {
  const result = await stampDigest(DIGEST, {
    calendars: [CALENDAR_A],
    nonce: NONCE,
    fetch: fakeFetch({ [CALENDAR_A]: () => reply(pendingResponse(CALENDAR_A)) }),
  });
  return result.proof;
}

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

describe("base64url", () => {
  it("round-trips and rejects non-canonical text", () => {
    const bytes = Uint8Array.of(0xfb, 0xff, 0x00, 0x01);
    assert.equal(encodeBase64Url(bytes), "-_8AAQ");
    assert.deepEqual(decodeBase64Url("-_8AAQ"), bytes);
    assert.equal(decodeBase64Url("-_8AAR"), null);
    assert.equal(decodeBase64Url("-_8AAQ=="), null);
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
