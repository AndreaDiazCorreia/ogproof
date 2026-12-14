import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { hexToBytes } from "@noble/hashes/utils.js";
import { ManifestStore } from "./store.ts";
import { get, manifestWith, pendingStamp, post, searchPath, startServer, stop } from "../../tests/fixtures/server.ts";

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
