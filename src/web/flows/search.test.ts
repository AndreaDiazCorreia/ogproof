import assert from "node:assert/strict";
import { test } from "node:test";
import type { FingerprintSet } from "#contract";
import { createManifest, supportedProfile } from "#registry";
import { fingerprints } from "../../../tests/fixtures/fingerprints.ts";
import { LEGACY_POLICY, signLegacyManifest } from "../../../tests/fixtures/legacy-manifest.ts";
import { gate, image, offline, photo, respond } from "../../../tests/fixtures/web-flow.ts";
import { APP_POLICY } from "../config/app-config.ts";
import { loadDeviceKey } from "../device/key-store.ts";
import type { VerifiedBundle } from "../index/bundle.ts";
import { createIndexClient } from "../index/index-client.ts";
import { describeCandidate, describeSearch } from "../views/index-view.ts";
import { createVerifyFlow } from "./verify-flow.ts";
import type { BundleState, QueryState, SearchState, VerifySource } from "./verify-flow.ts";

async function sent(requests: readonly unknown[]) {
  while (requests.length === 0) await new Promise((resolve) => setImmediate(resolve));
}

async function manifestFor(set: FingerprintSet) {
  const key = await loadDeviceKey(undefined);
  const result = await createManifest({ fingerprints: set, signer: key.signer });
  assert.ok(result.ok);
  return result.value;
}

const record = (manifest: unknown, reportedGlobalDistance = 0, extra: object = {}) => ({
  manifest,
  reportedGlobalDistance,
  ...extra,
});

const found = (candidates: unknown[], truncated = false) => () => respond({ candidates, truncated });

/** Each search is answered by the next handler; the last one repeats. */
function searcher(...handlers: (() => Response | Promise<Response>)[]) {
  const urls: string[] = [];
  const client = createIndexClient({
    fetch: async (url) => {
      urls.push(url);
      return handlers[Math.min(urls.length, handlers.length) - 1]!();
    },
  });
  const bundles: BundleState[] = [];
  const queries: QueryState[] = [];
  const searches: (SearchState | null)[] = [];
  const sources: VerifySource[] = [];
  const records: (VerifiedBundle | null)[] = [];
  let reads = 0;
  const flow = createVerifyFlow({
    readPhoto: async (bytes) => {
      reads++;
      return { ok: true, value: { image, fingerprints: fingerprints(0, bytes[0]!) } };
    },
    showBundle: (state) => bundles.push(state),
    showQuery: (state) => queries.push(state),
    search: client.search,
    showSource: (source) => sources.push(source),
    showSearch: (state) => searches.push(state),
    showRecord: (record) => records.push(record),
  });
  flow.setSource("search");
  const query = () => queries.at(-1)!;
  const results = () => searches.at(-1) ?? null;
  const ids = () => results()?.candidates.map(({ bundle }) => bundle.reference.manifest.registrationId);
  return { flow, urls, bundles, queries, sources, records, query, results, ids, reads: () => reads };
}

test("lists only candidates that pass local checks, with distances computed here", async () => {
  const near = await manifestFor(fingerprints(2));
  const nearer = await manifestFor(fingerprints(1));
  const far = await manifestFor(fingerprints(17));
  const tampered = { ...near, tiles: [{ ...near.tiles[0]!, meanRgb: [9, 0, 0] }, ...near.tiles.slice(1)] };
  const unsigned = await manifestFor(fingerprints(0));
  const injected = { ...unsigned, payload: { ...unsigned.payload, policy: LEGACY_POLICY } };
  const { flow, urls, query, results, ids } = searcher(
    found(
      [
        record(near, 0),
        record(nearer, 64),
        record(far, 0),
        record(tampered),
        record(injected),
        record(near, 2),
        record(nearer, -1),
        record(nearer, 1, { integrity: "valid" }),
        { manifest: nearer },
        null,
      ],
      true,
    ),
  );
  await flow.selectPhoto(photo(0));

  assert.equal(new URL(urls[0]!, "http://localhost").searchParams.get("maxDistance"), "16");
  assert.deepEqual(query(), { status: "searched", image });
  assert.deepEqual(ids(), [nearer.registrationId, near.registrationId]);
  assert.deepEqual(results()!.candidates.map((candidate) => candidate.globalDistance), [1, 2]);
  assert.equal(results()!.selected, null);
  assert.equal(results()!.truncated, true);
  assert.equal(results()!.rejected.length, 8);
  assert.match(results()!.rejected[0]!, /Global distance 17, computed here, .*cutoff of 16/);
  assert.ok(results()!.rejected.includes("The same registration ID was returned twice."));

  const summary = describeSearch(results()!);
  assert.equal(summary.headline, "2 candidate references");
  assert.match(summary.notes.join(" "), /not a confidence score or the share of the photo left unchanged/);
  assert.match(summary.warnings.join(" "), /returned, so some are missing/);
  assert.match(summary.warnings.join(" "), /rejected by local checks: 8/);
  assert.deepEqual(describeCandidate(results()!.candidates[0]!, 0), {
    name: "Reference 1",
    shortId: nearer.registrationId.slice(0, 12),
    agreement: "63 of 64 global hash bits agree",
    claimed: "Claimed time: not declared",
  });
});

test("the only candidate that passes local checks is selected and compared by itself", async () => {
  const only = await manifestFor(fingerprints(1, 200));
  const tampered = { ...only, tiles: [{ ...only.tiles[0]!, meanRgb: [9, 0, 0] }, ...only.tiles.slice(1)] };
  const far = await manifestFor(fingerprints(17));
  const { flow, query, results, records } = searcher(
    found([record(tampered), record(only), record(far, 0)], true),
  );
  await flow.selectPhoto(photo(0));

  assert.equal(results()!.selected, only.registrationId);
  const compared = query();
  assert.ok(compared.status === "compared");
  assert.equal(compared.result.regions[0]!.meanColorDistance, 200);
  assert.equal(records.at(-1)?.reference.manifest.registrationId, only.registrationId);

  const { headline, notes, warnings } = describeSearch(results()!);
  assert.equal(headline, "1 candidate reference");
  assert.match(notes.join(" "), /does not make it the right or original reference/);
  assert.equal(warnings.length, 2);
  assert.doesNotMatch([headline, ...notes, ...warnings].join(" "), /unique/i);
});

test("rejected records are never selected, whatever the server says about them", async () => {
  const manifest = await manifestFor(fingerprints(1));
  const tampered = { ...manifest, tiles: [{ ...manifest.tiles[0]!, meanRgb: [9, 0, 0] }, ...manifest.tiles.slice(1)] };
  const far = await manifestFor(fingerprints(17));
  const { flow, query, results, records } = searcher(found([record(tampered, 0), record(far, 0)]));
  await flow.selectPhoto(photo(0));

  assert.equal(results()!.selected, null);
  assert.deepEqual(query(), { status: "searched", image });
  assert.ok(records.every((shown) => shown === null));
  assert.equal(describeSearch(results()!).headline, "No match found");
});

test("several candidates wait for a choice", async () => {
  const first = await manifestFor(fingerprints(1));
  const second = await manifestFor(fingerprints(2));
  const { flow, queries, query, results, records } = searcher(found([record(second), record(first)]));
  await flow.selectPhoto(photo(0));

  assert.equal(results()!.selected, null);
  assert.deepEqual(query(), { status: "searched", image });
  assert.ok(queries.every((state) => state.status !== "compared"));
  assert.ok(records.every((shown) => shown === null));
});

test("a server build starts on the index search and reads nothing", () => {
  const { flow, urls, sources, query, results, reads } = searcher(found([]));
  flow.start();
  assert.deepEqual(sources, ["search"]);
  assert.deepEqual(query(), { status: "search-ready" });
  assert.equal(results(), null);
  assert.equal(urls.length, 0);
  assert.equal(reads(), 0);
});

test("the photo stays through no match and failure, and is searched again only on request", async () => {
  const manifest = await manifestFor(fingerprints(1));
  const { flow, urls, query, results, reads } = searcher(found([]), offline, found([record(manifest)]));
  await flow.searchCurrent();
  assert.equal(urls.length, 0, "there is no photo to search with yet");

  await flow.selectPhoto(photo(0));
  assert.deepEqual(query(), { status: "searched", image });
  await flow.searchCurrent();
  const failed = query();
  assert.ok(failed.status === "error");
  assert.equal(failed.image, image);
  assert.equal(results(), null);

  await flow.searchCurrent();
  assert.equal(query().status, "compared");
  assert.equal(results()!.selected, manifest.registrationId);
  assert.equal(urls.length, 3);
  assert.equal(reads(), 1);

  flow.setSource("bundle");
  await flow.searchCurrent();
  assert.equal(urls.length, 3);
});

test("a photo that cannot be read leaves no earlier photo behind", async () => {
  let reads = 0;
  const queries: QueryState[] = [];
  const flow = createVerifyFlow({
    readPhoto: async () =>
      reads++ === 0
        ? { ok: true, value: { image, fingerprints: fingerprints(0) } }
        : { ok: false, error: { code: "invalid_image", message: "Broken photo" } },
    showBundle: () => {},
    showQuery: (state) => queries.push(state),
    search: createIndexClient({ fetch: async () => found([])() }).search,
    showSource: () => {},
    showSearch: () => {},
    showRecord: () => {},
  });
  await flow.selectPhoto(photo(0));
  await flow.selectPhoto(photo(0));
  assert.deepEqual(queries.at(-1), { status: "error", message: "Broken photo" });
});

test("a manifest signing a global limit of 12 is eligible up to the search cutoff of 16", async () => {
  // The applied policy keeps its global limit separate from index search.
  assert.deepEqual(
    [APP_POLICY.globalMaxHamming, APP_POLICY.structureMaxHamming, APP_POLICY.meanColorMaxDelta],
    [12, 20, 4],
  );
  assert.deepEqual([APP_POLICY.version, APP_POLICY.stdColorMaxDelta, APP_POLICY.flatVarianceThreshold], [2, 4, 25]);
  const edge = await signLegacyManifest(fingerprints(16, 13), (await loadDeviceKey(undefined)).signer);
  const beyond = await manifestFor(fingerprints(17));
  const { flow, query, results, ids } = searcher(found([record(edge, 0), record(beyond, 0)]));
  await flow.selectPhoto(photo(0));

  assert.deepEqual(ids(), [edge.registrationId]);
  assert.equal(results()!.candidates[0]!.globalDistance, 16);
  assert.equal(results()!.rejected.length, 1);
  assert.match(results()!.rejected[0]!, /Global distance 17/);

  flow.selectCandidate(edge.registrationId);
  const compared = query();
  assert.ok(compared.status === "compared");
  assert.deepEqual(compared.result.policy, APP_POLICY);
  assert.equal(compared.result.regions.length, 64);
  assert.equal(compared.result.regions[0]!.status, "difference_detected");
});

test("signature and profile checks still apply within the search cutoff", async () => {
  const signed = await manifestFor(fingerprints(16));
  const first = signed.signature.startsWith("A") ? "B" : "A";
  const forged = { ...signed, signature: `${first}${signed.signature.slice(1)}` };
  const otherProfile = await manifestFor({
    ...fingerprints(16),
    profile: supportedProfile(4),
    tiles: fingerprints(16).tiles.slice(0, 16),
  });
  const { flow, results, ids } = searcher(found([record(forged), record(otherProfile)]));
  await flow.selectPhoto(photo(0));

  assert.deepEqual(ids(), []);
  assert.deepEqual(results()!.rejected, [
    "Signature does not verify",
    "Manifest profile differs from the locally supported profile",
  ]);
});

test("the chosen candidate is compared with the photo already read", async () => {
  const changed = await manifestFor(fingerprints(1, 200));
  const same = await manifestFor(fingerprints(2));
  const { flow, query, results, reads } = searcher(found([record(changed), record(same)]));
  await flow.selectPhoto(photo(0));

  flow.selectCandidate("0".repeat(64));
  assert.equal(query().status, "searched");
  flow.selectCandidate(changed.registrationId);
  const first = query();
  assert.ok(first.status === "compared");
  assert.equal(first.result.globalDistance, 1);
  assert.equal(first.result.regions[0]!.meanColorDistance, 200);
  assert.equal(results()!.selected, changed.registrationId);

  flow.selectCandidate(same.registrationId);
  const second = query();
  assert.ok(second.status === "compared");
  assert.equal(second.result.status, "no_differences_detected");
  assert.equal(reads(), 1);
});

test("the selected candidate keeps its proof for offline use, still not checked", async () => {
  const manifest = await manifestFor(fingerprints(1));
  const evidence = { format: "opentimestamps", proof: "AAAA" };
  const { flow, bundles, query, results, sources, records } = searcher(
    found([record(manifest, 1, { timestampEvidence: evidence })]),
  );
  await flow.selectPhoto(photo(0));
  const [candidate] = results()!.candidates;
  assert.deepEqual(JSON.parse(candidate!.bundleText), { manifest, timestampEvidence: evidence });
  assert.equal(candidate!.bundle.timestamp.status, "not_checked");
  assert.deepEqual(candidate!.bundle.timestampEvidence, evidence);
  assert.equal(records.at(-1), candidate!.bundle, "the only candidate is already selected");

  flow.selectCandidate(manifest.registrationId);
  assert.equal(records.filter((shown) => shown === candidate!.bundle).length, 2, "choosing again retries");
  await flow.importCandidate();
  assert.equal(sources.at(-1), "bundle");
  assert.equal(results(), null);
  // The photo stays, now compared with the imported copy of the reference.
  assert.equal(query().status, "compared");
  const imported = bundles.at(-1);
  assert.ok(imported?.status === "verified");
  assert.equal(imported.bundle.reference.manifest.registrationId, manifest.registrationId);
  assert.equal(imported.bundle.hasTimestampProof, true);
  assert.equal(records.at(-1), imported.bundle);
});

test("an empty result is worded as no match, and a failure is not an empty result", async () => {
  const { flow, query, results } = searcher(found([]), offline);
  await flow.selectPhoto(photo(0));
  assert.equal(describeSearch(results()!).headline, "No match found");
  assert.match(describeSearch(results()!).notes[0]!, /never registered/);

  await flow.selectPhoto(photo(0));
  assert.equal(results(), null);
  const failed = query();
  assert.ok(failed.status === "error");
  assert.match(failed.message, /Search failed.*could not be reached/);
});

test("a network error after a result removes the earlier candidates", async () => {
  const manifest = await manifestFor(fingerprints(1));
  const { flow, query, results } = searcher(found([record(manifest)]), offline);
  await flow.selectPhoto(photo(0));
  flow.selectCandidate(manifest.registrationId);
  await flow.selectPhoto(photo(0));
  assert.equal(results(), null);
  assert.equal(query().status, "error");
  flow.selectCandidate(manifest.registrationId);
  assert.equal(query().status, "error");
});

test("a late search answer cannot replace a newer photo, source or bundle", async () => {
  const older = await manifestFor(fingerprints(1));
  const newer = await manifestFor(fingerprints(2));
  const held = gate();
  const slow = async () => {
    await held.opened;
    return found([record(older)])();
  };
  const first = searcher(slow, found([record(newer)]));
  const pending = first.flow.selectPhoto(photo(0));
  // The first request must be on the wire before it can arrive late.
  await sent(first.urls);
  await first.flow.selectPhoto(photo(0));
  held.open();
  await pending;
  assert.deepEqual(first.ids(), [newer.registrationId]);
  assert.equal(first.results()!.selected, newer.registrationId);
  assert.equal(first.query().status, "compared");
  assert.equal(first.queries.filter((state) => state.status === "compared").length, 1);

  const release = gate();
  const second = searcher(async () => {
    await release.opened;
    return found([record(older)])();
  });
  const abandoned = second.flow.selectPhoto(photo(0));
  await sent(second.urls);
  second.flow.setSource("bundle");
  release.open();
  await abandoned;
  assert.equal(second.results(), null);
  assert.deepEqual(second.query(), { status: "locked", image });
  assert.ok(second.queries.every((state) => state.status !== "compared"));
});

test("switching source drops candidates but keeps the verified bundle", async () => {
  const manifest = await manifestFor(fingerprints(1));
  const bytes = new TextEncoder().encode(JSON.stringify({ manifest }));
  const { flow, query, results } = searcher(found([record(manifest)]));
  await flow.selectPhoto(photo(0));

  flow.setSource("bundle");
  assert.equal(results(), null);
  assert.deepEqual(query(), { status: "locked", image });
  // The photo already on screen is compared as soon as there is a reference.
  await flow.selectBundle({ name: "b.json", size: bytes.length, arrayBuffer: async () => bytes.buffer });
  assert.equal(query().status, "compared");

  flow.setSource("search");
  assert.deepEqual(query(), { status: "search-ready", image });
  flow.setSource("bundle");
  assert.equal(query().status, "compared");
});

test("importing a candidate never shows the previously imported bundle again", async () => {
  const older = await manifestFor(fingerprints(2));
  const manifest = await manifestFor(fingerprints(1));
  const bytes = new TextEncoder().encode(JSON.stringify({ manifest: older }));
  const { flow, records } = searcher(found([record(manifest)]));
  flow.setSource("bundle");
  await flow.selectBundle({ name: "old.json", size: bytes.length, arrayBuffer: async () => bytes.buffer });
  const previous = records.at(-1);
  assert.equal(previous?.reference.manifest.registrationId, older.registrationId);

  flow.setSource("search");
  await flow.selectPhoto(photo(0));
  flow.selectCandidate(manifest.registrationId);
  await flow.importCandidate();
  assert.equal(records.filter((shown) => shown === previous).length, 1);
  assert.equal(records.at(-1)?.reference.manifest.registrationId, manifest.registrationId);
});

test("without a server, the flow starts on bundle import and search cannot be turned on", async () => {
  const sources: VerifySource[] = [];
  const queries: QueryState[] = [];
  const flow = createVerifyFlow({
    readPhoto: async () => assert.fail("no photo is read"),
    showBundle: () => {},
    showQuery: (state) => queries.push(state),
    search: null,
    showSource: (source) => sources.push(source),
    showSearch: () => {},
    showRecord: () => {},
  });
  flow.start();
  flow.setSource("search");
  await flow.selectPhoto(photo(0));
  await flow.searchCurrent();
  assert.deepEqual(sources, ["bundle"]);
  assert.deepEqual(queries, [{ status: "locked" }]);
});

test("expanded search checks the wider cutoff locally and requires an explicit choice", async () => {
  const edge = await manifestFor(fingerprints(21));
  const far = await manifestFor(fingerprints(22));
  const { flow, urls, query, results, reads } = searcher(found([]), found([record(edge, 64), record(far, 0)]));
  await flow.selectPhoto(photo(0));
  await flow.searchCurrent("expanded");
  assert.equal(reads(), 1);
  assert.equal(new URL(urls[1]!, "http://localhost").searchParams.get("maxDistance"), "21");
  assert.equal(results()!.candidates.length, 1);
  assert.equal(results()!.selected, null);
  assert.equal(query().status, "searched");
  assert.match(results()!.rejected[0]!, /cutoff of 21/);
  assert.match(describeSearch(results()!).warnings[0]!, /Unrelated photos/);
  flow.selectCandidate(edge.registrationId);
  assert.equal(query().status, "compared");
  await flow.selectPhoto(photo(0));
  assert.equal(results()!.cutoff, 16);
  assert.equal(results()!.candidates.length, 0);
});

test("expanded search cannot replace a successful search", async () => {
  const only = await manifestFor(fingerprints(5));
  const { flow, urls, results } = searcher(found([record(only)]));
  await flow.selectPhoto(photo(0));
  await flow.searchCurrent("expanded");
  assert.equal(urls.length, 1);
  assert.equal(results()!.selected, only.registrationId);
});
