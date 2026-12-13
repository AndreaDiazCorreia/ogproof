// Publish and search, through the real client with an injected fetch.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { FingerprintSet, Manifest } from "#contract";
import type { DecodedImage } from "#engine";
import { createManifest, supportedProfile } from "#registry";
import { LEGACY_POLICY, signLegacyManifest } from "../../registry/legacy-manifest.fixture.ts";
import { APP_POLICY, APP_PROFILE } from "../config/app-config.ts";
import { createIndexClient } from "../index/index-client.ts";
import { describeCandidate, describePublication, describeSearch, OFFLINE_NOTE } from "../views/index-view.ts";
import { loadDeviceKey } from "../device/key-store.ts";
import { createRegisterFlow, NOT_PUBLISHED } from "./register-flow.ts";
import type { PickedFile, Publication } from "./register-flow.ts";
import { createVerifyFlow } from "./verify-flow.ts";
import type { BundleState, QueryState, SearchState, VerifySource } from "./verify-flow.ts";
import type { VerifiedBundle } from "../index/bundle.ts";

const image: DecodedImage = {
  data: new Uint8Array(4),
  width: 1,
  height: 1,
  orientation: 1,
  orientationApplied: true,
};

/** A fake photo's first byte is the number of bits set in its global hash. */
function fingerprints(bits: number, red = 0): FingerprintSet {
  return {
    profile: APP_PROFILE,
    globalHash: ((1n << BigInt(bits)) - 1n).toString(16).padStart(16, "0"),
    tiles: Array.from({ length: 64 }, (_, index) => ({
      index,
      structureHash: "0000000000000000",
      meanRgb: [index === 0 ? red : 0, 0, 0],
      stdRgb: [0, 0, 0],
      lumaVariance: 100,
    })),
  };
}

function photo(value: number): PickedFile {
  const bytes = Uint8Array.of(value);
  return { name: `private-name-${value}.jpg`, size: 1, arrayBuffer: async () => bytes.buffer };
}

function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

async function sent(requests: readonly unknown[]) {
  while (requests.length === 0) await new Promise((resolve) => setImmediate(resolve));
}

const respond = (value: unknown, status = 200) =>
  new Response(JSON.stringify({ ok: true, value }), { status });

function receiptFor(body: string, change: object = {}) {
  return {
    status: "registered",
    registrationId: (JSON.parse(body) as Manifest).registrationId,
    disposition: "created",
    receivedAt: "2026-12-13T17:00:00.000Z",
    reportedTimestamp: { status: "pending" },
    ...change,
  };
}

/** Each POST is answered by the next handler; the last one repeats. */
async function publisher(...handlers: ((body: string) => Response | Promise<Response>)[]) {
  const bodies: string[] = [];
  const client = createIndexClient({
    fetch: async (_url, init) => {
      const body = init.body as string;
      bodies.push(body);
      return handlers[Math.min(bodies.length, handlers.length) - 1]!(body);
    },
  });
  const key = await loadDeviceKey(undefined);
  let signatures = 0;
  const signer = {
    ...key.signer,
    sign: (message: Uint8Array) => {
      signatures++;
      return key.signer.sign(message);
    },
  };
  const shown: Publication[] = [];
  const flow = createRegisterFlow({
    fingerprint: async (bytes) => ({ ok: true, value: fingerprints(bytes[0]!) }),
    loadKey: async () => ({ ...key, signer }),
    now: () => new Date(),
    show: () => {},
    submit: client.register,
    showPublication: (publication) => shown.push(publication),
  });
  const last = () => shown.at(-1)!;
  return { flow, bodies, last, signatures: () => signatures };
}

const accepted = (change: object = {}, status = 201) => (body: string) =>
  respond(receiptFor(body, change), status);
const offline = () => Promise.reject(new TypeError("fetch failed"));

test("publishes only on request, uploading nothing but the manifest", async () => {
  const { flow, bodies, last } = await publisher(accepted());
  await flow.publish();
  await flow.select(photo(1));
  assert.equal(bodies.length, 0);
  assert.equal(last(), NOT_PUBLISHED);

  await flow.publish();
  assert.equal(bodies.length, 1);
  assert.deepEqual(JSON.parse(bodies[0]!), flow.current()!.manifest);
  assert.doesNotMatch(bodies[0]!, /private-name/);
  assert.equal(last().receipt?.registrationId, flow.current()!.manifest.registrationId);
});

test("an acknowledgment from a retry updates only the registration it names", async () => {
  const { flow, last } = await publisher(offline);
  await flow.select(photo(1));
  await flow.publish();
  assert.equal(last().receipt, null);
  const id = flow.current()!.manifest.registrationId;
  const receipt = {
    status: "registered",
    registrationId: id,
    disposition: "already_exists",
    receivedAt: "2026-12-13T19:00:00.000Z",
    reportedTimestamp: { status: "pending" },
  } as const;

  flow.acknowledge({ ...receipt, registrationId: "f".repeat(64) });
  assert.equal(last().receipt, null);
  flow.acknowledge(receipt);
  assert.deepEqual(last(), { publishing: false, receipt, error: null });
});

test("a double click sends one request", async () => {
  const held = gate();
  const { flow, bodies, last } = await publisher(async (body) => {
    await held.opened;
    return accepted()(body);
  });
  await flow.select(photo(1));
  const first = flow.publish();
  const second = flow.publish();
  assert.equal(last().publishing, true);
  assert.equal(last().receipt, null);
  held.open();
  await Promise.all([first, second]);
  assert.equal(bodies.length, 1);
  assert.equal(last().publishing, false);
});

test("retries send the same bytes and never sign again", async () => {
  const { flow, bodies, last, signatures } = await publisher(
    offline,
    () => new Response("", { status: 500 }),
    accepted(),
  );
  await flow.select(photo(1));
  const bundleText = flow.current()!.bundleText;

  await flow.publish();
  assert.equal(last().receipt, null);
  assert.equal(last().error?.code, "network_error");
  assert.equal(flow.current()!.bundleText, bundleText);
  await flow.publish();
  assert.equal(last().error?.code, "invalid_response");
  await flow.publish();
  assert.ok(last().receipt);
  assert.equal(last().error, null);

  assert.equal(new Set(bodies).size, 1);
  assert.equal(bodies.length, 3);
  assert.equal(signatures(), 1);
});

test("a receipt with a timestamp error is kept and can be updated", async () => {
  const failed = { status: "error", message: "calendars down" };
  const { flow, last } = await publisher(
    accepted({ reportedTimestamp: failed }),
    offline,
    accepted({ disposition: "already_exists" }, 200),
  );
  await flow.select(photo(1));
  await flow.publish();
  assert.deepEqual(last().receipt?.reportedTimestamp, failed);
  assert.equal(last().error, null);

  await flow.publish();
  assert.deepEqual(last().receipt?.reportedTimestamp, failed);
  assert.equal(last().error?.code, "network_error");

  await flow.publish();
  assert.deepEqual(last().receipt?.reportedTimestamp, { status: "pending" });
  assert.equal(last().receipt?.disposition, "already_exists");
});

test("a late acknowledgment for an earlier photo does not mark the new one", async () => {
  const held = gate();
  const { flow, bodies, last } = await publisher(async (body) => {
    await held.opened;
    return accepted()(body);
  }, accepted());
  await flow.select(photo(1));
  const older = flow.publish();
  await flow.select(photo(2));
  held.open();
  await older;
  assert.deepEqual(last(), NOT_PUBLISHED);

  // The earlier request does not block publishing the new registration.
  await flow.publish();
  assert.equal(bodies.length, 2);
  assert.equal(last().receipt?.registrationId, flow.current()!.manifest.registrationId);
});

test("an earlier request still in flight does not block the new photo", async () => {
  const held = gate();
  const { flow, last } = await publisher(async (body) => {
    await held.opened;
    return accepted()(body);
  }, accepted());
  await flow.select(photo(1));
  const older = flow.publish();
  await flow.select(photo(2));
  await flow.publish();
  const newId = flow.current()!.manifest.registrationId;
  held.open();
  await older;
  assert.equal(last().receipt?.registrationId, newId);
});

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

  const summary = describeSearch(results()!, 16);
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

  const { headline, notes, warnings } = describeSearch(results()!, 16);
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
  assert.equal(describeSearch(results()!, 16).headline, "No match found");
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
  assert.equal(describeSearch(results()!, 16).headline, "No match found");
  assert.match(describeSearch(results()!, 16).notes[0]!, /never registered/);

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

test("publication and timestamp states are worded separately", () => {
  const receipt = {
    status: "registered",
    registrationId: "a".repeat(64),
    disposition: "created",
    receivedAt: "2026-12-13T17:00:00.000Z",
    reportedTimestamp: { status: "error", message: "calendars down" },
  } as const;
  const error = { code: "network_error", message: "The index server could not be reached." } as const;

  const local = describePublication(NOT_PUBLISHED, true);
  assert.equal(local.title, "Created locally, not published");
  assert.equal(local.disabled, false);

  const failed = describePublication({ publishing: false, receipt: null, error }, true);
  assert.equal(failed.title, "Created locally, not published");
  assert.match(failed.message, /Publication not confirmed.*may or may not have stored/);

  const stamped = describePublication({ publishing: false, receipt, error: null }, true);
  assert.equal(stamped.title, "Registered in the index");
  assert.equal(stamped.tone, "done");
  assert.match(stamped.receipt![2]![1], /Server reports an error: calendars down\. The registration stands/);

  const later = describePublication({ publishing: false, receipt, error }, true);
  assert.equal(later.title, "Registered in the index");
  assert.match(later.message, /earlier acknowledgment still stands/);

  const confirmed = describePublication(
    { publishing: false, receipt: { ...receipt, reportedTimestamp: { status: "confirmed" } }, error: null },
    true,
  );
  assert.match(confirmed.receipt![2]![1], /Server reports: confirmed.*not a verified date/);

  const standalone = describePublication(NOT_PUBLISHED, false);
  assert.equal(standalone.disabled, true);
  assert.equal(standalone.message, OFFLINE_NOTE);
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
