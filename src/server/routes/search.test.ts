import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { hexToBytes } from "@noble/hashes/utils.js";
import { decodeBase64Url, inspectOtsProof } from "#registry";
import { get, manifestWith, post, searchPath, startServer, stop } from "../server.fixture.ts";
import type { Harness } from "../server.fixture.ts";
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

// The same vectors as src/engine/dhash.test.ts: the server may not import the engine.
const VECTORS = [
  ["0000000000000000", "0000000000000000", 0],
  ["0000000000000000", "ffffffffffffffff", 64],
  ["8000000000000000", "0000000000000001", 2],
  ["0f0f0f0f0f0f0f0f", "f0f0f0f0f0f0f0f0", 64],
  ["123456789abcdef0", "123456789abcdef1", 1],
] as const;

describe("hamming", () => {
  it("agrees with the engine's distance on shared vectors", () => {
    for (const [a, b, expected] of VECTORS) assert.equal(hamming(a, b), expected, `${a} ${b}`);
  });
});
