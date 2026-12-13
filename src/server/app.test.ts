import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";
import type { GridSize, Manifest, TileDescriptor } from "#contract";
import {
  canonicalize,
  createLocalSigner,
  createManifest,
  decodeBase64Url,
  inspectOtsProof,
  stampDigest,
  supportedProfile,
  upgradeOtsProof,
} from "#registry";
import { LEGACY_POLICY, signLegacyManifest } from "../registry/legacy-manifest.fixture.ts";
import {
  createRequestListener,
  retryMissingTimestamps,
  STAMP_IN_PROGRESS,
  STAMP_RETRY_DELAY_MS,
  upgradePendingTimestamps,
  type ServerOptions,
  type StampFunction,
} from "./app.ts";
import { RateLimiter } from "./rate-limit.ts";
import { ManifestStore } from "./store.ts";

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
  store: ManifestStore = new ManifestStore(":memory:"),
  extra: Partial<ServerOptions> = {},
): Promise<Harness> {
  const server = createServer(createRequestListener({ store, stamp, now, ...(maxBodyBytes ? { maxBodyBytes } : {}), ...extra }));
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

describe("records with and without a signed policy", () => {
  it("indexes and returns both unchanged", async () => {
    const harness = await startServer();
    try {
      const current = await manifestWith("0000000000000000");
      const older = await signLegacyManifest(
        { profile: current.payload.profile, globalHash: "0000000000000001", tiles: current.tiles },
        SIGNER,
      );
      for (const manifest of [current, older]) {
        assert.equal((await post(harness.base, JSON.stringify(manifest))).status, 201);
        assert.equal((await post(harness.base, JSON.stringify(manifest))).json.value.disposition, "already_exists");
      }
      const { json } = await get(harness.base, searchPath());
      assert.deepEqual(
        json.value.candidates.map((c: any) => canonicalize(c.manifest)),
        [canonicalize(current), canonicalize(older)],
      );
    } finally {
      await stop(harness);
    }
  });

  it("rejects a policy added to or changed in a signed payload", async () => {
    const harness = await startServer();
    try {
      const current = await manifestWith("0000000000000003");
      const older = await signLegacyManifest(
        { profile: current.payload.profile, globalHash: "0000000000000003", tiles: current.tiles },
        SIGNER,
      );
      for (const [manifest, policy] of [
        [current, LEGACY_POLICY],
        [older, { ...LEGACY_POLICY, structureMaxHamming: 11 }],
      ] as const) {
        const tampered = { ...manifest, payload: { ...manifest.payload, policy } };
        const { status, json } = await post(harness.base, JSON.stringify(tampered));
        assert.equal(status, 400);
        assert.equal(json.error.code, "invalid_signature");
      }
    } finally {
      await stop(harness);
    }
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
      socket.write(`${requestLine}\r\nHost: ${hostname}\r\nConnection: close\r\n\r\n`);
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

  it("drops a proof without supported attestations so the record is stamped again", async () => {
    let clock = Date.parse("2026-12-13T17:00:00.000Z");
    let calls = 0;
    const unusableThenGood: StampFunction = async (digest) => {
      calls += 1;
      const reply = calls === 1 ? attestation("0102030405060708", new Uint8Array()) : pendingAttestation();
      return (await stampDigest(digest, { calendars: [CALENDAR], fetch: calendarReplying(reply) })).proof;
    };
    const harness = await startServer(unusableThenGood, undefined, () => new Date(clock));
    try {
      const manifest = await manifestWith("00000000000000d3");
      const first = await post(harness.base, JSON.stringify(manifest));
      assert.equal(first.json.value.reportedTimestamp.status, "error");
      assert.equal(harness.store.get(manifest.registrationId)?.proof, null);
      clock += STAMP_RETRY_DELAY_MS;
      const retry = await post(harness.base, JSON.stringify(manifest));
      assert.equal(calls, 2);
      assert.deepEqual(retry.json.value.reportedTimestamp, { status: "pending" });
    } finally {
      await stop(harness);
    }
  });

  it("reports the outcome of the latest retry when it fails again", async () => {
    let clock = Date.parse("2026-12-13T17:00:00.000Z");
    let calls = 0;
    const failing: StampFunction = async () => Promise.reject(new Error(`calendars down (attempt ${++calls})`));
    const harness = await startServer(failing, undefined, () => new Date(clock));
    try {
      const body = JSON.stringify(await manifestWith("00000000000000d7"));
      await post(harness.base, body);
      clock += STAMP_RETRY_DELAY_MS;
      const retry = await post(harness.base, body);
      assert.deepEqual(retry.json.value.reportedTimestamp, { status: "error", message: "calendars down (attempt 2)" });
    } finally {
      await stop(harness);
    }
  });
});

function calendarReplying(bytes: Uint8Array, delayMs = 0): typeof fetch {
  return (async () => {
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    return new Response(new Uint8Array(bytes));
  }) as unknown as typeof fetch;
}

function attestation(tagHex: string, payload: Uint8Array): Uint8Array {
  return concatBytes(Uint8Array.of(0x00), hexToBytes(tagHex), Uint8Array.of(payload.length), payload);
}

function pendingFor(uri: string): Uint8Array {
  const bytes = new TextEncoder().encode(uri);
  return attestation("83dfe30d2ef90c8e", concatBytes(Uint8Array.of(bytes.length), bytes));
}

describe("database migration", () => {
  it("migrates a database created before last_stamp_attempt, keeping records and proofs", async () => {
    const directory = await mkdtemp(join(tmpdir(), "ogproof-"));
    const path = join(directory, "old.db");
    try {
      const manifest = await manifestWith("00000000000000d0");
      const proof = await pendingStamp(hexToBytes(manifest.registrationId));
      const legacy = new DatabaseSync(path);
      legacy.exec(`CREATE TABLE manifests (
        registration_id TEXT PRIMARY KEY, profile_id TEXT NOT NULL, profile_version INTEGER NOT NULL,
        grid_size INTEGER NOT NULL, global_hash TEXT NOT NULL, manifest_json TEXT NOT NULL,
        received_at TEXT NOT NULL, ots_proof BLOB, timestamp_status TEXT NOT NULL, timestamp_message TEXT)`);
      legacy
        .prepare("INSERT INTO manifests VALUES (?, 'ogproof-image', 1, 8, ?, ?, '2026-12-13T16:00:00.000Z', ?, 'pending', NULL)")
        .run(manifest.registrationId, manifest.payload.globalHash, JSON.stringify(manifest), proof);
      legacy.close();

      const harness = await startServer(pendingStamp, undefined, undefined, new ManifestStore(path));
      try {
        const stored = harness.store.get(manifest.registrationId);
        assert.equal(stored?.lastStampAttempt, "2026-12-13T16:00:00.000Z");
        assert.deepEqual(stored?.proof, proof);
        const found = await get(harness.base, searchPath({ globalHash: "00000000000000d0", maxDistance: "0" }));
        assert.equal(found.status, 200);
        assert.equal(found.json.value.candidates[0].manifest.registrationId, manifest.registrationId);
        const retry = await post(harness.base, JSON.stringify(manifest));
        assert.equal(retry.status, 200);
        assert.equal(retry.json.value.receivedAt, "2026-12-13T16:00:00.000Z");
      } finally {
        await stop(harness);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("concurrent stamping", () => {
  it("stamps only once when two resubmissions retry at the same time", async () => {
    let clock = Date.parse("2026-12-13T17:00:00.000Z");
    let calls = 0;
    const slowStamp: StampFunction = async (digest) => {
      calls += 1;
      if (calls === 1) throw new Error("calendars down");
      return (await stampDigest(digest, { calendars: [CALENDAR], fetch: calendarReplying(pendingAttestation(), 50) })).proof;
    };
    const harness = await startServer(slowStamp, undefined, () => new Date(clock));
    try {
      const body = JSON.stringify(await manifestWith("00000000000000d1"));
      await post(harness.base, body);
      clock += STAMP_RETRY_DELAY_MS;
      const [a, b] = await Promise.all([post(harness.base, body), post(harness.base, body)]);
      assert.equal(calls, 2);
      assert.deepEqual([a.status, b.status], [200, 200]);
    } finally {
      await stop(harness);
    }
  });

  it("stamps once when the first registration arrives twice at the same time", async () => {
    let calls = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const gatedStamp: StampFunction = async (digest) => {
      calls += 1;
      await gate;
      return pendingStamp(digest);
    };
    const harness = await startServer(gatedStamp);
    try {
      const manifest = await manifestWith("00000000000000d4");
      const body = JSON.stringify(manifest);
      const first = post(harness.base, body);
      while (calls === 0) await new Promise((resolve) => setTimeout(resolve, 5));
      const second = await post(harness.base, body);
      assert.equal(second.status, 200);
      assert.deepEqual(second.json.value.reportedTimestamp, STAMP_IN_PROGRESS);
      release();
      const created = await first;
      assert.equal(created.status, 201);
      assert.deepEqual(created.json.value.reportedTimestamp, { status: "pending" });
      assert.equal(calls, 1);
      assert.ok(harness.store.get(manifest.registrationId)?.proof);
    } finally {
      await stop(harness);
    }
  });

  it("reserves each periodic retry just before stamping it, not the whole batch", async () => {
    let clock = Date.parse("2026-12-13T17:00:00.000Z");
    const now = () => new Date(clock);
    const failing: StampFunction = async () => Promise.reject(new Error("calendars down"));
    const harness = await startServer(failing, undefined, now);
    try {
      const first = await manifestWith("00000000000000d5");
      const second = await manifestWith("00000000000000d6");
      await post(harness.base, JSON.stringify(first));
      await post(harness.base, JSON.stringify(second));
      clock += STAMP_RETRY_DELAY_MS;

      const stamped = new Map<string, number>();
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => (release = resolve));
      let slowStarted = false;
      const slow: StampFunction = async (digest) => {
        const id = bytesToHex(digest);
        stamped.set(id, (stamped.get(id) ?? 0) + 1);
        slowStarted = true;
        await gate;
        return pendingStamp(digest);
      };
      const fast: StampFunction = async (digest) => {
        const id = bytesToHex(digest);
        stamped.set(id, (stamped.get(id) ?? 0) + 1);
        return pendingStamp(digest);
      };
      const slowRun = retryMissingTimestamps(harness.store, slow, now);
      while (!slowStarted) await new Promise((resolve) => setTimeout(resolve, 5));
      clock += 2 * STAMP_RETRY_DELAY_MS;
      await retryMissingTimestamps(harness.store, fast, now);
      release();
      await slowRun;

      const secondInLine = [first.registrationId, second.registrationId].sort()[1] as string;
      assert.equal(stamped.get(secondInLine), 1);
    } finally {
      await stop(harness);
    }
  });
});

describe("upgrade races", () => {
  it("never lets a slower upgrade overwrite a confirmed proof", async () => {
    const harness = await startServer();
    try {
      const manifest = await manifestWith("00000000000000d2");
      await post(harness.base, JSON.stringify(manifest));
      const height = Uint8Array.of(0xa0, 0x9f, 0x37);
      const block = concatBytes(Uint8Array.of(0x08), attestation("0588960d73d71901", height));
      const slowPending = upgradePendingTimestamps(harness.store, async (proof) =>
        (await upgradeOtsProof(proof, { calendars: [CALENDAR], fetch: calendarReplying(pendingFor("https://other.example"), 50) }))
          .proof,
      );
      const fastConfirmed = upgradePendingTimestamps(harness.store, async (proof) =>
        (await upgradeOtsProof(proof, { calendars: [CALENDAR], fetch: calendarReplying(block) })).proof,
      );
      assert.deepEqual(await Promise.all([slowPending, fastConfirmed]), [0, 1]);
      assert.deepEqual(harness.store.get(manifest.registrationId)?.timestamp, { status: "confirmed" });
    } finally {
      await stop(harness);
    }
  });
});

describe("rate limiting", () => {
  it("counts requests per client in fixed windows", () => {
    const limiter = new RateLimiter({ limit: 2, windowMs: 60_000 });
    assert.deepEqual([limiter.take("a", 0), limiter.take("a", 1_000), limiter.take("a", 2_000)], [0, 0, 58]);
    assert.equal(limiter.take("b", 2_000), 0);
    assert.equal(limiter.take("a", 60_000), 0);
    assert.throws(() => new RateLimiter({ limit: 0, windowMs: 1 }), RangeError);
  });

  it("answers 429 with Retry-After once a client exceeds the registration limit", async () => {
    let clock = Date.parse("2026-12-13T17:00:00.000Z");
    const harness = await startServer(pendingStamp, undefined, () => new Date(clock), undefined, {
      rateLimits: { register: { limit: 2, windowMs: 60_000 } },
      clientKey: (request) => String(request.headers["x-test-client"] ?? "default"),
    });
    try {
      const body = JSON.stringify(await manifestWith("00000000000000e0"));
      const send = (client: string) =>
        fetch(`${harness.base}/manifests`, { method: "POST", headers: { "x-test-client": client }, body });
      assert.deepEqual([(await send("a")).status, (await send("a")).status], [201, 200]);
      const limited = await send("a");
      assert.equal(limited.status, 429);
      assert.equal(limited.headers.get("retry-after"), "60");
      assert.equal(((await limited.json()) as any).error.code, "registration_rejected");
      assert.equal((await send("b")).status, 200);
      clock += 60_000;
      assert.equal((await send("a")).status, 200);
    } finally {
      await stop(harness);
    }
  });

  it("limits searches separately from registrations", async () => {
    const harness = await startServer(pendingStamp, undefined, undefined, undefined, {
      rateLimits: { search: { limit: 1, windowMs: 60_000 } },
    });
    try {
      assert.equal((await get(harness.base, searchPath())).status, 200);
      const limited = await get(harness.base, searchPath());
      assert.equal(limited.status, 429);
      assert.equal(limited.json.ok, false);
      assert.equal((await post(harness.base, JSON.stringify(await manifestWith("00000000000000e1")))).status, 201);
      assert.equal((await get(harness.base, "/health")).status, 200);
    } finally {
      await stop(harness);
    }
  });
});

describe("website", () => {
  let directory: string;
  let harness: Harness;
  before(async () => {
    directory = await mkdtemp(join(tmpdir(), "ogproof-web-"));
    const site = join(directory, "site");
    await mkdir(join(site, "assets"), { recursive: true });
    await writeFile(join(site, "index.html"), "<!doctype html><title>ogproof</title>");
    await writeFile(join(site, "assets", "app-abc123.js"), "console.log(1);");
    await writeFile(join(directory, "secret.txt"), "outside the site");
    harness = await startServer(pendingStamp, undefined, undefined, undefined, { staticDir: site });
  });
  after(async () => {
    await stop(harness);
    await rm(directory, { recursive: true, force: true });
  });

  it("serves the entry page with a content security policy and no caching", async () => {
    const response = await fetch(`${harness.base}/`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(response.headers.get("cache-control"), "no-cache");
    assert.match(response.headers.get("content-security-policy") ?? "", /script-src 'self'/);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(await response.text(), "<!doctype html><title>ogproof</title>");
  });

  it("serves hashed assets as immutable", async () => {
    const response = await fetch(`${harness.base}/assets/app-abc123.js`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "text/javascript; charset=utf-8");
    assert.match(response.headers.get("cache-control") ?? "", /immutable/);
  });

  it("answers HEAD without a body", async () => {
    const response = await fetch(`${harness.base}/index.html`, { method: "HEAD" });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-length"), "37");
    assert.equal(await response.text(), "");
  });

  it("never serves files outside the site", async () => {
    for (const path of ["/../secret.txt", "/%2e%2e/secret.txt", "/assets/%2e%2e/%2e%2e/secret.txt", "/%2e%2e%2fsecret.txt"]) {
      const reply = await rawRequest(harness.base, `GET ${path} HTTP/1.1`);
      assert.doesNotMatch(reply, /outside the site/, path);
      assert.match(reply, /^HTTP\/1\.1 (404|400) /, path);
    }
    assert.equal((await rawRequest(harness.base, "GET /%E0%A4%A HTTP/1.1")).split(" ")[1], "400");
  });

  it("returns 404 for missing files, directories and unknown types", async () => {
    assert.equal((await fetch(`${harness.base}/missing.html`)).status, 404);
    assert.equal((await fetch(`${harness.base}/assets`)).status, 404);
    assert.equal((await fetch(`${harness.base}/index.php`)).status, 404);
  });

  it("keeps the API working alongside the site, under /api only for unknown API paths", async () => {
    assert.deepEqual(await get(harness.base, "/api/health"), { status: 200, json: { ok: true } });
    assert.equal((await get(harness.base, searchPath())).status, 200);
    assert.equal((await fetch(`${harness.base}/api/index.html`)).status, 404);
  });
});
