import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { canonicalize } from "#registry";
import { LEGACY_POLICY, signLegacyManifest } from "../../../tests/fixtures/legacy-manifest.ts";
import { SIGNER, get, manifestWith, pendingStamp, post, searchPath, stampCount, startServer, stop } from "../../../tests/fixtures/server.ts";
import type { Harness } from "../../../tests/fixtures/server.ts";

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
    const calls = stampCount();
    const first = await post(harness.base, JSON.stringify(manifest));
    const second = await post(harness.base, JSON.stringify(manifest));
    assert.equal(first.status, 201);
    assert.equal(second.status, 200);
    assert.equal(second.json.value.disposition, "already_exists");
    assert.equal(second.json.value.registrationId, manifest.registrationId);
    assert.equal(second.json.value.receivedAt, first.json.value.receivedAt);
    assert.equal(stampCount(), calls + 1);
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
