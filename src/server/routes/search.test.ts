import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { hexToBytes } from "@noble/hashes/utils.js";
import { VECTORS } from "../../../tests/fixtures/hamming-vectors.ts";
import { decodeBase64Url, inspectOtsProof } from "#registry";
import { get, manifestWith, post, searchPath, startServer, stop } from "../../../tests/fixtures/server.ts";
import type { Harness } from "../../../tests/fixtures/server.ts";
import { hamming } from "./search.ts";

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

  it("keeps the closest records and breaks ties by ID even when better candidates arrive last", async () => {
    const hash = "0000000000000000";
    const tied = await Promise.all([1, 2, 3].map((seed) => manifestWith("0000000000000001", 16, seed)));
    tied.sort((a, b) => b.registrationId.localeCompare(a.registrationId));
    const closest = await manifestWith(hash, 16);
    for (const manifest of [...tied, closest]) {
      assert.equal((await post(harness.base, JSON.stringify(manifest))).status, 201);
    }
    const limited = await get(harness.base, searchPath({ gridSize: "16", limit: "2" }));
    assert.equal(limited.json.value.truncated, true);
    assert.deepEqual(
      limited.json.value.candidates.map((c: any) => c.manifest.registrationId),
      [closest.registrationId, tied[2]!.registrationId],
    );
    const exact = await get(harness.base, searchPath({ gridSize: "16", limit: "1", maxDistance: "0" }));
    assert.equal(exact.json.value.truncated, false);
  });

  it("matches an exhaustive ranking at the API limit, including ties and exact cutoffs", async (t) => {
    const local = await startServer();
    t.after(() => stop(local));
    const ranking: { id: string; distance: number }[] = [];
    for (let i = 0; i < 25; i++) {
      const distance = 1 + ((i * 7) % 5);
      const hash = ((1n << BigInt(distance)) - 1n).toString(16).padStart(16, "0");
      const manifest = await manifestWith(hash, 4, i);
      assert.equal((await post(local.base, JSON.stringify(manifest))).status, 201);
      ranking.push({ id: manifest.registrationId, distance });
    }
    ranking.sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id));
    for (const [limit, cutoff] of [[1, 0], [3, 1], [20, 4], [20, 5]] as const) {
      const path = searchPath({ gridSize: "4", limit: String(limit), maxDistance: String(cutoff) });
      const { status, json } = await get(local.base, path);
      assert.equal(status, 200);
      const eligible = ranking.filter(({ distance }) => distance <= cutoff);
      assert.equal(json.value.truncated, eligible.length > limit);
      assert.deepEqual(
        json.value.candidates.map((c: any) => ({ id: c.manifest.registrationId, distance: c.reportedGlobalDistance })),
        eligible.slice(0, limit),
      );
    }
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
      searchPath({ profileId: "" }),
      searchPath({ profileId: "x".repeat(101) }),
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

describe("hamming", () => {
  it("agrees with the engine's distance on shared vectors", () => {
    for (const [a, b, expected] of VECTORS) assert.equal(hamming(a, b), expected, `${a} ${b}`);
  });
});
