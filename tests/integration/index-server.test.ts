// The web flows against the real index server over local HTTP, with a temporary
// database. Stamping uses a local stand-in for the calendar; nothing leaves the machine.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { canonicalize } from "#registry";
import { pendingStamp, startServer, stop } from "../fixtures/server.ts";
import { bundleFingerprints as fingerprints } from "../fixtures/fingerprints.ts";
import { signLegacyManifest } from "../fixtures/legacy-manifest.ts";
import { ManifestStore } from "../../src/server/store.ts";
import { APP_POLICY } from "../../src/web/config/app-config.ts";
import { createIndexClient } from "../../src/web/index/index-client.ts";
import { loadDeviceKey } from "../../src/web/device/key-store.ts";
import { createRegisterFlow } from "../../src/web/flows/register-flow.ts";
import type { PickedFile, Publication } from "../../src/web/flows/register-flow.ts";
import { createVerifyFlow } from "../../src/web/flows/verify-flow.ts";
import type { QueryState, SearchState } from "../../src/web/flows/verify-flow.ts";

const photo: PickedFile = { name: "private.jpg", size: 1, arrayBuffer: async () => new ArrayBuffer(1) };

test("publishes, searches and compares against the real index server", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ogproof-web-"));
  const store = new ManifestStore(join(directory, "index.db"));
  let stampFails = false;
  const harness = await startServer(async (digest) => {
    if (stampFails) throw new Error("calendars down");
    return pendingStamp(digest);
  }, undefined, undefined, store);
  try {
    const baseUrl = harness.base + "/api";
    const client = createIndexClient({ fetch, baseUrl });

    const key = await loadDeviceKey(undefined);
    let publication: Publication | undefined;
    const register = createRegisterFlow({
      fingerprint: async () => ({ ok: true, value: fingerprints }),
      loadKey: async () => key,
      now: () => new Date(),
      show: () => {},
      submit: client.register,
      showPublication: (next) => (publication = next),
    });

    await register.select(photo);
    await register.publish();
    const receipt = publication?.receipt;
    assert.ok(receipt, publication?.error?.message);
    assert.equal(receipt.disposition, "created");
    assert.equal(receipt.registrationId, register.current()!.manifest.registrationId);
    assert.deepEqual(receipt.reportedTimestamp, { status: "pending" });

    await register.publish();
    assert.equal(publication?.receipt?.disposition, "already_exists");
    assert.equal(publication?.receipt?.receivedAt, receipt.receivedAt);
    assert.equal(store.entries("ogproof-image", 1, 8).length, 1);

    let query: QueryState | undefined;
    let search: SearchState | null = null;
    let queryHash = fingerprints.globalHash;
    const verify = createVerifyFlow({
      readPhoto: async () => ({
        ok: true,
        value: {
          image: {
            data: new Uint8Array(4),
            width: 1,
            height: 1,
            orientation: 1,
            orientationApplied: true,
          },
          fingerprints: { ...fingerprints, globalHash: queryHash },
        },
      }),
      showBundle: () => {},
      showQuery: (next) => (query = next),
      search: client.search,
      showSource: () => {},
      showSearch: (next) => (search = next),
      showRecord: () => {},
    });
    verify.setSource("search");
    await verify.selectPhoto(photo);
    const results = search as SearchState | null;
    // The only reference found is compared without a further choice.
    assert.equal(query?.status, "compared");
    assert.equal(results?.selected, receipt.registrationId);
    assert.deepEqual(results?.rejected, []);
    assert.equal(results?.candidates.length, 1);
    assert.equal(results.candidates[0]!.globalDistance, 0);
    // The server attached its proof; this page cannot check it.
    assert.equal(results.candidates[0]!.bundle.hasTimestampProof, true);
    assert.equal(results.candidates[0]!.bundle.timestamp.status, "not_checked");

    // A record with a signed policy is indexed and found beside the new one, unchanged.
    const older = await signLegacyManifest(fingerprints, key.signer);
    const accepted = await client.register(older);
    assert.ok(accepted.ok, accepted.ok ? "" : accepted.error.message);
    await verify.selectPhoto(photo);
    const both = search as SearchState | null;
    assert.deepEqual(both?.rejected, []);
    assert.equal(both.candidates.length, 2);
    for (const manifest of [older, register.current()!.manifest]) {
      const listed: SearchState["candidates"][number] | undefined = both.candidates.find(
        ({ bundle }) => bundle.reference.manifest.registrationId === manifest.registrationId,
      );
      assert.equal(canonicalize(listed?.bundle.reference.manifest), canonicalize(manifest));
      verify.selectCandidate(manifest.registrationId);
      const compared = query as QueryState | undefined;
      assert.ok(compared?.status === "compared");
      assert.deepEqual(compared.result.policy, APP_POLICY);
    }

    // 16 and then 17 bits away from the registered global hash.
    for (const [mask, distances] of [[0xffffn, [16]], [0x1ffffn, []]] as const) {
      queryHash = (BigInt(`0x${fingerprints.globalHash}`) ^ mask).toString(16).padStart(16, "0");
      await verify.selectPhoto(photo);
      const at = search as SearchState | null;
      // Both records share the global hash.
      assert.deepEqual(
        at?.candidates.map((candidate) => candidate.globalDistance),
        distances.flatMap((distance) => [distance, distance]),
      );
      assert.deepEqual(at?.rejected, []);
    }

    stampFails = true;
    await register.select(photo);
    await register.publish();
    assert.equal(publication?.receipt?.disposition, "created");
    assert.deepEqual(publication?.receipt?.reportedTimestamp, { status: "error", message: "calendars down" });
  } finally {
    await stop(harness);
    await rm(directory, { recursive: true, force: true });
  }
});
