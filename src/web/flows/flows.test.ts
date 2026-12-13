import assert from "node:assert/strict";
import { test } from "node:test";
import type { FingerprintSet, Result } from "#contract";
import type { DecodedImage } from "#engine";
import { createLocalSigner, createManifest } from "#registry";
import { LEGACY_POLICY, signLegacyManifest } from "../../registry/legacy-manifest.fixture.ts";
import { APP_POLICY, APP_PROFILE } from "../config/app-config.ts";
import { serializeBundle } from "../index/bundle.ts";
import { createRegionView } from "../views/region-view.ts";
import type { RegionViewState } from "../views/region-view.ts";
import { loadDeviceKey } from "../device/key-store.ts";
import type { DeviceKey } from "../device/key-store.ts";
import { createRegisterFlow } from "./register-flow.ts";
import type { PickedFile, RegisterState } from "./register-flow.ts";
import { createVerifyFlow } from "./verify-flow.ts";
import type { BundleState, QueryPhoto, QueryState } from "./verify-flow.ts";

// The first byte of a fake photo selects its global hash and the color of region 0.
function describePhoto(photo: Uint8Array): Result<FingerprintSet> {
  const value = photo[0]!;
  return {
    ok: true,
    value: {
      profile: APP_PROFILE,
      globalHash: value === 255 ? "ffffffffffffffff" : "0000000000000000",
      tiles: Array.from({ length: 64 }, (_, index) => ({
        index,
        structureHash: "0000000000000000",
        meanRgb: [index === 0 ? value : 0, 0, 0],
        stdRgb: [0, 0, 0],
        lumaVariance: 100,
      })),
    },
  };
}

const image: DecodedImage = {
  data: new Uint8Array(4),
  width: 1,
  height: 1,
  orientation: 1,
  orientationApplied: true,
};

function file(bytes: Uint8Array | string, name = "photo.jpg"): PickedFile {
  const content = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  return { name, size: content.length, arrayBuffer: async () => new Uint8Array(content).buffer };
}

const photo = (value: number) => file(Uint8Array.of(value), `${value}.jpg`);

function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

async function register(overrides: { slow?: number; hold?: Promise<void>; loadKey?: () => Promise<DeviceKey> } = {}) {
  const key = await loadDeviceKey(undefined);
  const states: RegisterState[] = [];
  let signatures = 0;
  const signer = {
    ...key.signer,
    sign: (message: Uint8Array) => {
      signatures++;
      return key.signer.sign(message);
    },
  };
  const flow = createRegisterFlow({
    fingerprint: async (bytes) => {
      if (bytes[0] === overrides.slow) await overrides.hold;
      return bytes[0] === 0
        ? { ok: false, error: { code: "invalid_image", message: "Broken photo" } }
        : describePhoto(bytes);
    },
    loadKey: overrides.loadKey ?? (async () => ({ ...key, signer })),
    now: () => new Date("2026-12-13T12:00:00.000Z"),
    show: (state) => states.push(state),
    submit: null,
    showPublication: () => {},
  });
  return { flow, states, signatures: () => signatures };
}

test("signs once; downloading again returns the same bundle and ID", async () => {
  const { flow, states, signatures } = await register();
  await flow.select(photo(1));
  const first = flow.current();
  assert.ok(first);
  assert.equal(flow.current(), first);
  assert.equal(states.at(-1)?.status, "created");
  assert.equal(first.manifest.payload.claimedAt, "2026-12-13T12:00:00.000Z");
  assert.equal("policy" in first.manifest.payload, false);
  assert.equal(JSON.parse(first.bundleText).manifest.registrationId, first.manifest.registrationId);
  assert.equal(signatures(), 1);
  // Only the manifest is exported: no key material and no file name.
  assert.deepEqual(Object.keys(JSON.parse(first.bundleText)), ["manifest"]);
  assert.doesNotMatch(first.bundleText, /1\.jpg/);
});

test("a new selection or an error clears the previous registration", async () => {
  const { flow, states } = await register();
  await flow.select(photo(1));
  const pending = flow.select(photo(0));
  assert.equal(flow.current(), null);
  await pending;
  assert.equal(flow.current(), null);
  assert.deepEqual(states.at(-1), { status: "error", message: "Broken photo" });
});

test("a slow earlier selection cannot replace a newer one", async () => {
  const held = gate();
  const { flow, states, signatures } = await register({ slow: 1, hold: held.opened });
  const older = flow.select(photo(1));
  await flow.select(photo(2));
  const newer = flow.current();
  held.open();
  await older;
  assert.equal(flow.current(), newer);
  assert.equal(newer?.fileName, "2.jpg");
  assert.equal(states.at(-1)?.status, "created");
  assert.equal(signatures(), 1);
});

test("a key failure is shown and nothing is signed", async () => {
  const { flow, states, signatures } = await register({
    loadKey: async () => {
      throw new Error("The saved signing key is unreadable.");
    },
  });
  await flow.select(photo(1));
  assert.equal(flow.current(), null);
  assert.deepEqual(states.at(-1), { status: "error", message: "The saved signing key is unreadable." });
  assert.equal(signatures(), 0);
});

async function bundleText(value: number): Promise<string> {
  const { flow } = await register();
  await flow.select(photo(value));
  return flow.current()!.bundleText;
}

function verifier(readPhoto?: (bytes: Uint8Array) => Promise<Result<QueryPhoto>>) {
  const bundles: BundleState[] = [];
  const queries: QueryState[] = [];
  let reads = 0;
  const flow = createVerifyFlow({
    readPhoto: async (bytes) => {
      reads++;
      if (readPhoto) return readPhoto(bytes);
      const fingerprints = describePhoto(bytes);
      assert.ok(fingerprints.ok);
      return { ok: true, value: { image, fingerprints: fingerprints.value } };
    },
    showBundle: (state) => bundles.push(state),
    showQuery: (state) => queries.push(state),
    search: null,
    showSource: () => {},
    showSearch: () => {},
    showRecord: () => {},
  });
  const compared = () => {
    const last = queries.at(-1);
    assert.equal(last?.status, "compared");
    return (last as Extract<QueryState, { status: "compared" }>).result;
  };
  return { flow, bundles, queries, compared, reads: () => reads };
}

test("compares a copy with a verified bundle", async () => {
  const { flow, compared, bundles } = verifier();
  await flow.selectBundle(file(await bundleText(1)));
  assert.equal(bundles.at(-1)?.status, "verified");

  await flow.selectPhoto(photo(1));
  assert.equal(compared().status, "no_differences_detected");
  assert.equal(compared().exceedsGlobalThreshold, false);

  await flow.selectPhoto(photo(200));
  const changed = compared().regions.filter((region) => region.status === "difference_detected");
  assert.deepEqual(changed.map((region) => region.index), [0]);
});

test("a copy far beyond the global cutoff is still inspected region by region", async () => {
  const { flow, compared } = verifier();
  await flow.selectBundle(file(await bundleText(1)));
  await flow.selectPhoto(photo(255));
  const result = compared();
  assert.equal(result.globalDistance, 64);
  assert.equal(result.exceedsGlobalThreshold, true);
  assert.equal(result.policy.globalMaxHamming, 12);
  assert.equal(result.regions.length, 64);
  assert.equal(result.regions[0]!.meanColorDistance, 254);
});

test("a validly signed bundle with another grid cannot be inspected", async () => {
  const fingerprints = describePhoto(Uint8Array.of(1));
  assert.ok(fingerprints.ok);
  const { profile, tiles } = fingerprints.value;
  const signed = await createManifest({
    fingerprints: {
      ...fingerprints.value,
      profile: { ...profile, grid: { ...profile.grid, size: 4 as const } },
      tiles: tiles.slice(0, 16),
    },
    signer: createLocalSigner(new Uint8Array(32).fill(7)),
  });
  assert.ok(signed.ok);
  const { flow, bundles, queries, reads } = verifier();
  await flow.selectBundle(file(serializeBundle({ manifest: signed.value })));
  assert.equal(bundles.at(-1)?.status, "error");
  assert.deepEqual(queries.at(-1), { status: "locked" });
  await flow.selectPhoto(photo(1));
  assert.equal(reads(), 0);
});

test("an older bundle is inspected under the app policy, not the one it signed", async () => {
  const fingerprints = describePhoto(Uint8Array.of(1));
  assert.ok(fingerprints.ok);
  const permissive = { ...LEGACY_POLICY, meanColorMaxDelta: 255, stdColorMaxDelta: 255 };
  const manifest = await signLegacyManifest(fingerprints.value, createLocalSigner(new Uint8Array(32).fill(7)), permissive);
  const { flow, bundles, compared } = verifier();
  await flow.selectBundle(file(serializeBundle({ manifest })));
  assert.equal(bundles.at(-1)?.status, "verified");
  await flow.selectPhoto(photo(200));
  assert.deepEqual(compared().policy, APP_POLICY);
  assert.equal(compared().regions[0]!.status, "difference_detected");
});

test("a new photo, a bad photo and a new bundle each clear the region view", async () => {
  const { flow, queries } = verifier(async (bytes) => {
    const fingerprints = describePhoto(bytes);
    assert.ok(fingerprints.ok);
    return bytes[0] === 0
      ? { ok: false, error: { code: "invalid_image", message: "Broken photo" } }
      : { ok: true, value: { image, fingerprints: fingerprints.value } };
  });
  const shown: RegionViewState[] = [];
  const view = createRegionView((state) => shown.push(state));
  // The same wiring as main.ts: every query state clears, then a comparison loads.
  const apply = () => {
    for (const state of queries.splice(0)) {
      view.clear();
      if (state.status === "compared") view.load(state.result);
    }
  };
  const inspectAndSelect = async () => {
    await flow.selectPhoto(photo(255));
    apply();
    view.select(63);
    assert.equal(shown.at(-1)?.selected, 63);
  };
  const assertCleared = () => {
    assert.equal(shown.at(-1)?.inspection, null);
    assert.equal(shown.at(-1)?.selected, null);
  };
  const text = await bundleText(1);
  await flow.selectBundle(file(text));

  await inspectAndSelect();
  view.setMode("color");
  assert.equal(shown.at(-1)?.selected, 63);
  await flow.selectPhoto(photo(200));
  apply();
  assert.equal(shown.at(-1)?.selected, null);
  assert.equal(shown.at(-1)?.mode, "color");

  await inspectAndSelect();
  await flow.selectPhoto(photo(0));
  apply();
  assertCleared();

  // The photo stays and is compared with the new reference, with nothing selected.
  await inspectAndSelect();
  await flow.selectBundle(file(text));
  apply();
  assert.equal(shown.at(-1)?.selected, null);
  assert.equal(shown.at(-1)?.inspection?.globalDistance, 64);

  view.select(63);
  await flow.selectBundle(file("not json"));
  apply();
  assertCleared();
});

test("the preview belongs to the latest selection and is cleared before the next one", async () => {
  const held = gate();
  const previews: (DecodedImage | null)[] = [];
  const older = { ...image, width: 2 };
  const flow = createRegisterFlow({
    fingerprint: async (bytes, preview) => {
      if (bytes[0] === 1) await held.opened;
      preview(bytes[0] === 1 ? older : image);
      return describePhoto(bytes);
    },
    loadKey: () => loadDeviceKey(undefined),
    now: () => new Date(),
    show: () => {},
    showPreview: (next) => previews.push(next),
    submit: null,
    showPublication: () => {},
  });
  const first = flow.select(photo(1));
  await flow.select(photo(2));
  held.open();
  await first;
  assert.deepEqual(previews, [null, null, image]);
});

test("a tampered bundle blocks comparison, even after a valid one", async () => {
  const { flow, bundles, queries, reads } = verifier();
  const text = await bundleText(1);
  await flow.selectBundle(file(text));
  await flow.selectBundle(file(text.replace('"meanRgb":[1,0,0]', '"meanRgb":[2,0,0]')));
  assert.equal(bundles.at(-1)?.status, "error");
  assert.deepEqual(queries.at(-1), { status: "locked" });
  await flow.selectPhoto(photo(1));
  assert.equal(reads(), 0);
  assert.ok(queries.every((state) => state.status !== "compared"));
});

test("a photo still processing when the bundle changes is discarded", async () => {
  const held = gate();
  const { flow, queries } = verifier(async (bytes) => {
    await held.opened;
    const fingerprints = describePhoto(bytes);
    assert.ok(fingerprints.ok);
    return { ok: true, value: { image, fingerprints: fingerprints.value } };
  });
  await flow.selectBundle(file(await bundleText(1)));
  const pending = flow.selectPhoto(photo(1));
  await flow.selectBundle(file("not json"));
  held.open();
  await pending;
  assert.deepEqual(queries.at(-1), { status: "locked" });
});

test("a slow earlier bundle cannot become the reference", async () => {
  const held = gate();
  const { flow, bundles } = verifier();
  const text = await bundleText(1);
  const slow: PickedFile = { ...file(text), arrayBuffer: async () => (await held.opened, file(text).arrayBuffer()) };
  const older = flow.selectBundle(slow);
  await flow.selectBundle(file("{}"));
  held.open();
  await older;
  assert.equal(bundles.at(-1)?.status, "error");
});
