import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";
import type { ComparisonPolicy, GridSize, Manifest, TileDescriptor } from "#contract";
import {
  createLocalSigner,
  createManifest,
  decodeBase64Url,
  inspectOtsProof,
  stampDigest,
  supportedProfile,
  upgradeOtsProof,
} from "#registry";
import {
  createRequestListener,
  retryMissingTimestamps,
  STAMP_RETRY_DELAY_MS,
  upgradePendingTimestamps,
  type StampFunction,
} from "./app.ts";
import { ManifestStore } from "./store.ts";

const POLICY: ComparisonPolicy = {
  id: "ogproof-comparison",
  version: 1,
  decisionRule: "structure-or-color-v1",
  globalMaxHamming: 12,
  structureMaxHamming: 10,
  meanColorMaxDelta: 18,
  stdColorMaxDelta: 12,
  flatVarianceThreshold: 25,
};
const SIGNER = createLocalSigner(new Uint8Array(32).fill(3));
const CALENDAR = "https://calendar.example";

function pendingAttestation(): Uint8Array {
  const uri = new TextEncoder().encode(CALENDAR);
  const payload = concatBytes(Uint8Array.of(uri.length), uri);
  return concatBytes(Uint8Array.of(0x00), hexToBytes("83dfe30d2ef90c8e"), Uint8Array.of(payload.length), payload);
}

const fakeCalendar = (async () => new Response(new Uint8Array(pendingAttestation()))) as unknown as typeof fetch;

let stampCalls = 0;
const pendingStamp: StampFunction = async (digest) => {
  stampCalls += 1;
  return (await stampDigest(digest, { calendars: [CALENDAR], fetch: fakeCalendar })).proof;
};

async function manifestWith(globalHash: string, size: GridSize = 8, seed = 0): Promise<Manifest> {
  const tiles: TileDescriptor[] = Array.from({ length: size * size }, (_, index) => ({
    index,
    structureHash: bytesToHex(sha256(Uint8Array.of(index, seed))).slice(0, 16),
    meanRgb: [index % 256, 10, 20],
    stdRgb: [5, 6, 7],
    lumaVariance: index,
  }));
  const result = await createManifest({
    fingerprints: { profile: supportedProfile(size), globalHash, tiles },
    policy: POLICY,
    signer: SIGNER,
  });
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

interface Harness {
  readonly base: string;
  readonly store: ManifestStore;
  readonly server: Server;
}

async function startServer(
  stamp: StampFunction = pendingStamp,
  maxBodyBytes?: number,
  now: () => Date = () => new Date("2026-12-13T17:00:00.000Z"),
): Promise<Harness> {
  const store = new ManifestStore(":memory:");
  const server = createServer(createRequestListener({ store, stamp, now, ...(maxBodyBytes ? { maxBodyBytes } : {}) }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}`, store, server };
}

async function stop(harness: Harness): Promise<void> {
  harness.server.close();
  await once(harness.server, "close");
  harness.store.close();
}

async function post(base: string, body: string, path = "/manifests"): Promise<{ status: number; json: any }> {
  const response = await fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body });
  return { status: response.status, json: await response.json() };
}

async function get(base: string, path: string): Promise<{ status: number; json: any }> {
  const response = await fetch(`${base}${path}`);
  return { status: response.status, json: await response.json() };
}

function searchPath(overrides: Record<string, string> = {}): string {
  const params = new URLSearchParams({
    globalHash: "0000000000000000",
    profileId: "ogproof-image",
    profileVersion: "1",
    gridSize: "8",
    maxDistance: "64",
    limit: "20",
    ...overrides,
  });
  return `/search?${params}`;
}

describe("POST /manifests", () => {
  let harness: Harness;
  before(async () => (harness = await startServer()));
  after(async () => stop(harness));

  it("registers a valid manifest and reports the timestamp separately", async () => {
    const manifest = await manifestWith("00000000000000ff");
    const { status, json } = await post(harness.base, JSON.stringify(manifest));
    assert.equal(status, 201);
    assert.deepEqual(json, {
      ok: true,
      value: {
        status: "registered",
        registrationId: manifest.registrationId,
        disposition: "created",
        receivedAt: "2026-12-13T17:00:00.000Z",
        reportedTimestamp: { status: "pending" },
      },
    });
  });

  it("is idempotent: a retry keeps one record, the same id and the original receipt time", async () => {
    const manifest = await manifestWith("00000000000000fe");
    const calls = stampCalls;
    const first = await post(harness.base, JSON.stringify(manifest));
    const second = await post(harness.base, JSON.stringify(manifest));
    assert.equal(first.status, 201);
    assert.equal(second.status, 200);
    assert.equal(second.json.value.disposition, "already_exists");
    assert.equal(second.json.value.registrationId, manifest.registrationId);
    assert.equal(second.json.value.receivedAt, first.json.value.receivedAt);
    assert.equal(stampCalls, calls + 1);
    assert.equal(harness.store.entries("ogproof-image", 1, 8).filter((e) => e.registrationId === manifest.registrationId).length, 1);
  });

  it("validates a retry of an existing id", async () => {
    const manifest = await manifestWith("00000000000000fd");
    await post(harness.base, JSON.stringify(manifest));
    const tampered = structuredClone(manifest) as any;
    tampered.tiles[0].lumaVariance += 1;
    const { status, json } = await post(harness.base, JSON.stringify(tampered));
    assert.equal(status, 400);
    assert.equal(json.error.code, "merkle_mismatch");
  });

  it("rejects duplicate JSON keys, invalid JSON and bare payloads", async () => {
    const manifest = await manifestWith("00000000000000fc");
    const text = JSON.stringify(manifest);
    const duplicated = `{"registrationId":"${"0".repeat(64)}",${text.slice(1)}`;
    assert.equal((await post(harness.base, duplicated)).json.error.code, "invalid_manifest");
    assert.equal((await post(harness.base, "{")).status, 400);
    assert.equal((await post(harness.base, JSON.stringify(manifest.payload))).json.error.code, "invalid_manifest");
  });

  it("also answers under /api", async () => {
    const manifest = await manifestWith("00000000000000fb");
    assert.equal((await post(harness.base, JSON.stringify(manifest), "/api/manifests")).status, 201);
  });
});

describe("POST /manifests edge cases", () => {
  it("registers even when no calendar accepts the stamp", async () => {
    const harness = await startServer(async () => Promise.reject(new Error("calendars down")));
    try {
      const { status, json } = await post(harness.base, JSON.stringify(await manifestWith("0000000000000001")));
      assert.equal(status, 201);
      assert.deepEqual(json.value.reportedTimestamp, { status: "error", message: "calendars down" });
    } finally {
      await stop(harness);
    }
  });

  it("rejects bodies over the limit", async () => {
    const harness = await startServer(pendingStamp, 1000);
    try {
      const { status, json } = await post(harness.base, JSON.stringify(await manifestWith("0000000000000002")));
      assert.equal(status, 413);
      assert.equal(json.error.code, "registration_rejected");
    } finally {
      await stop(harness);
    }
  });
});

describe("GET /search", () => {
  let harness: Harness;
  const ids: Record<string, string> = {};
  before(async () => {
    harness = await startServer();
    for (const [name, hash, size] of [
      ["exact", "0000000000000000", 8],
      ["one", "0000000000000001", 8],
      ["three", "0000000000000007", 8],
      ["far", "ffffffffffffffff", 8],
      ["otherGrid", "0000000000000000", 4],
    ] as const) {
      const manifest = await manifestWith(hash, size);
      ids[name] = manifest.registrationId;
      await post(harness.base, JSON.stringify(manifest));
    }
  });
  after(async () => stop(harness));

  it("returns candidates of the same grid sorted by distance, with proofs", async () => {
    const { status, json } = await get(harness.base, searchPath({ maxDistance: "10" }));
    assert.equal(status, 200);
    assert.equal(json.value.truncated, false);
    assert.deepEqual(
      json.value.candidates.map((c: any) => [c.manifest.registrationId, c.reportedGlobalDistance]),
      [[ids.exact, 0], [ids.one, 1], [ids.three, 3]],
    );
    const evidence = json.value.candidates[0].timestampEvidence;
    assert.equal(evidence.format, "opentimestamps");
    const proof = decodeBase64Url(evidence.proof);
    assert.ok(proof);
    assert.equal(inspectOtsProof(proof, hexToBytes(ids.exact as string)).status, "pending");
  });

  it("filters by grid size and reports truncation", async () => {
    const grid4 = await get(harness.base, searchPath({ gridSize: "4" }));
    assert.deepEqual(grid4.json.value.candidates.map((c: any) => c.manifest.registrationId), [ids.otherGrid]);
    const limited = await get(harness.base, searchPath({ limit: "2" }));
    assert.equal(limited.json.value.candidates.length, 2);
    assert.equal(limited.json.value.truncated, true);
  });

  it("returns an empty result for an unknown profile instead of an error", async () => {
    const { status, json } = await get(harness.base, searchPath({ profileId: "other" }));
    assert.equal(status, 200);
    assert.deepEqual(json.value, { candidates: [], truncated: false });
  });

  it("rejects malformed queries", async () => {
    const bad = [
      searchPath({ globalHash: "000000000000000G" }),
      searchPath({ globalHash: "ABCDEF0000000000" }),
      searchPath({ limit: "21" }),
      searchPath({ limit: "0" }),
      searchPath({ maxDistance: "65" }),
      searchPath({ gridSize: "5" }),
      searchPath({ profileVersion: "01" }),
      `${searchPath()}&extra=1`,
      `${searchPath()}&limit=3`,
      "/search?globalHash=0000000000000000",
    ];
    for (const path of bad) {
      const { status, json } = await get(harness.base, path);
      assert.equal(status, 400, path);
      assert.equal(json.ok, false, path);
    }
  });

  it("answers unknown routes with 404", async () => {
    assert.equal((await get(harness.base, "/nope")).status, 404);
  });
});

describe("upgradePendingTimestamps", () => {
  it("stores the upgraded proof once a Bitcoin attestation arrives", async () => {
    const harness = await startServer();
    try {
      const manifest = await manifestWith("00000000000000aa");
      await post(harness.base, JSON.stringify(manifest));
      const height = Uint8Array.of(0xa0, 0x9f, 0x37);
      const bitcoinPath = concatBytes(
        Uint8Array.of(0x08, 0x00),
        hexToBytes("0588960d73d71901"),
        Uint8Array.of(height.length),
        height,
      );
      const calendarWithBlock = (async () => new Response(new Uint8Array(bitcoinPath))) as unknown as typeof fetch;
      const changed = await upgradePendingTimestamps(harness.store, async (proof) => {
        return (await upgradeOtsProof(proof, { calendars: [CALENDAR], fetch: calendarWithBlock })).proof;
      });
      assert.equal(changed, 1);
      assert.deepEqual(harness.store.get(manifest.registrationId)?.timestamp, { status: "confirmed" });
      assert.equal(harness.store.pendingProofs().length, 0);
      const retry = await post(harness.base, JSON.stringify(manifest));
      assert.deepEqual(retry.json.value.reportedTimestamp, { status: "confirmed" });
    } finally {
      await stop(harness);
    }
  });

  it("leaves pending proofs alone while calendars have nothing", async () => {
    const harness = await startServer();
    try {
      await post(harness.base, JSON.stringify(await manifestWith("00000000000000ab")));
      assert.equal(await upgradePendingTimestamps(harness.store, async (proof) => proof), 0);
      assert.equal(harness.store.pendingProofs().length, 1);
    } finally {
      await stop(harness);
    }
  });
});

function rawRequest(base: string, requestLine: string): Promise<string> {
  const { hostname, port } = new URL(base);
  return new Promise((resolve, reject) => {
    const socket = connect(Number(port), hostname, () => {
      socket.end(`${requestLine}\r\nHost: ${hostname}\r\nConnection: close\r\n\r\n`);
    });
    let data = "";
    socket.on("data", (chunk) => (data += chunk.toString()));
    socket.on("end", () => resolve(data));
    socket.on("error", reject);
  });
}

describe("malformed requests", () => {
  it("answers an unparseable URL with 400 and keeps serving", async () => {
    const harness = await startServer();
    try {
      const reply = await rawRequest(harness.base, "GET //[ HTTP/1.1");
      assert.match(reply, /^HTTP\/1\.1 400 /);
      assert.deepEqual(await get(harness.base, "/health"), { status: 200, json: { ok: true } });
    } finally {
      await stop(harness);
    }
  });
});

describe("stamping after a failure", () => {
  function flakyStamp(failures: number): { stamp: StampFunction; calls: () => number } {
    let calls = 0;
    return {
      calls: () => calls,
      stamp: async (digest) => {
        calls += 1;
        if (calls <= failures) throw new Error("calendars down");
        return (await stampDigest(digest, { calendars: [CALENDAR], fetch: fakeCalendar })).proof;
      },
    };
  }

  it("stamps again on a resubmission once the retry delay has passed, keeping id and receivedAt", async () => {
    let clock = Date.parse("2026-12-13T17:00:00.000Z");
    const flaky = flakyStamp(1);
    const harness = await startServer(flaky.stamp, undefined, () => new Date(clock));
    try {
      const manifest = await manifestWith("00000000000000cc");
      const body = JSON.stringify(manifest);
      const first = await post(harness.base, body);
      assert.equal(first.status, 201);
      assert.equal(first.json.value.reportedTimestamp.status, "error");

      const early = await post(harness.base, body);
      assert.equal(early.json.value.reportedTimestamp.status, "error");
      assert.equal(flaky.calls(), 1);

      clock += STAMP_RETRY_DELAY_MS;
      const retried = await post(harness.base, body);
      assert.equal(retried.status, 200);
      assert.equal(flaky.calls(), 2);
      assert.deepEqual(retried.json.value, {
        status: "registered",
        registrationId: manifest.registrationId,
        disposition: "already_exists",
        receivedAt: first.json.value.receivedAt,
        reportedTimestamp: { status: "pending" },
      });
      const found = await get(harness.base, searchPath({ globalHash: "00000000000000cc", maxDistance: "0" }));
      assert.equal(found.json.value.candidates[0].timestampEvidence.format, "opentimestamps");
    } finally {
      await stop(harness);
    }
  });

  it("stamps records without proof in the periodic run, after the retry delay", async () => {
    let clock = Date.parse("2026-12-13T17:00:00.000Z");
    const now = () => new Date(clock);
    const flaky = flakyStamp(1);
    const harness = await startServer(flaky.stamp, undefined, now);
    try {
      const manifest = await manifestWith("00000000000000cd");
      await post(harness.base, JSON.stringify(manifest));
      assert.equal(await retryMissingTimestamps(harness.store, flaky.stamp, now), 0);
      assert.equal(flaky.calls(), 1);

      clock += STAMP_RETRY_DELAY_MS;
      assert.equal(await retryMissingTimestamps(harness.store, flaky.stamp, now), 1);
      const stored = harness.store.get(manifest.registrationId);
      assert.deepEqual(stored?.timestamp, { status: "pending" });
      assert.ok(stored?.proof);
      assert.equal(stored?.receivedAt, "2026-12-13T17:00:00.000Z");
      assert.equal(await retryMissingTimestamps(harness.store, flaky.stamp, now), 0);
      assert.equal(flaky.calls(), 2);
    } finally {
      await stop(harness);
    }
  });

  it("keeps the error and waits again when the retry also fails", async () => {
    let clock = Date.parse("2026-12-13T17:00:00.000Z");
    const now = () => new Date(clock);
    const flaky = flakyStamp(2);
    const harness = await startServer(flaky.stamp, undefined, now);
    try {
      const manifest = await manifestWith("00000000000000ce");
      await post(harness.base, JSON.stringify(manifest));
      clock += STAMP_RETRY_DELAY_MS;
      assert.equal(await retryMissingTimestamps(harness.store, flaky.stamp, now), 0);
      assert.equal(harness.store.get(manifest.registrationId)?.timestamp.status, "error");
      assert.equal(await retryMissingTimestamps(harness.store, flaky.stamp, now), 0);
      assert.equal(flaky.calls(), 2);
    } finally {
      await stop(harness);
    }
  });
});
