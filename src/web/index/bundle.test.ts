import assert from "node:assert/strict";
import { test } from "node:test";
import type { FingerprintSet, Manifest } from "#contract";
import { createLocalSigner, createManifest, supportedProfile } from "#registry";
import { LEGACY_POLICY, signLegacyManifest } from "../../registry/legacy-manifest.fixture.ts";
import { APP_PROFILE } from "../config/app-config.ts";
import { MAX_BUNDLE_BYTES, parseBundle, serializeBundle, verifyBundle } from "./bundle.ts";

const fingerprints: FingerprintSet = {
  profile: APP_PROFILE,
  globalHash: "0123456789abcdef",
  tiles: Array.from({ length: 64 }, (_, index) => ({
    index,
    structureHash: "00000000000000ff",
    meanRgb: [10, 20, 30],
    stdRgb: [4, 5, 6],
    lumaVariance: 100,
  })),
};

const signer = createLocalSigner(new Uint8Array(32).fill(7));

async function sign(set = fingerprints): Promise<Manifest> {
  const result = await createManifest({ fingerprints: set, signer, claimedAt: "2026-12-13T12:00:00.000Z" });
  assert.ok(result.ok);
  return result.value;
}

async function codeOf(bundle: unknown): Promise<string> {
  const result = await verifyBundle(typeof bundle === "string" ? bundle : JSON.stringify(bundle));
  return result.ok ? "valid" : result.error.code;
}

test("a signed bundle round-trips and verifies, with no timestamp claim", async () => {
  const manifest = await sign();
  const result = await verifyBundle(serializeBundle({ manifest }));
  assert.ok(result.ok);
  assert.deepEqual(result.value.reference.manifest, manifest);
  assert.deepEqual(result.value.timestamp, { status: "not_checked", reason: "no_evidence" });
  assert.equal(result.value.hasTimestampProof, false);
});

test("an attached timestamp proof is never reported as confirmed", async () => {
  const manifest = await sign();
  const proof = await verifyBundle(
    JSON.stringify({ manifest, timestampEvidence: { format: "opentimestamps", proof: "AAAA" } }),
  );
  assert.ok(proof.ok);
  assert.deepEqual(proof.value.timestamp, { status: "not_checked", reason: "verification_unavailable" });
  assert.equal(proof.value.hasTimestampProof, true);

  const claimed = await verifyBundle(JSON.stringify({ manifest, timestampEvidence: { status: "confirmed" } }));
  assert.ok(claimed.ok);
  assert.equal(claimed.value.timestamp.status, "error");
});

test("tampering with any signed or committed value is rejected", async () => {
  const manifest = await sign();
  const { payload, tiles } = manifest;
  const otherId = `${manifest.registrationId.startsWith("0") ? "1" : "0"}${manifest.registrationId.slice(1)}`;
  const otherSignature = `${manifest.signature.startsWith("A") ? "B" : "A"}${manifest.signature.slice(1)}`;
  const cases: readonly [unknown, string][] = [
    [{ ...manifest, tiles: [{ ...tiles[0], meanRgb: [11, 20, 30] }, ...tiles.slice(1)] }, "merkle_mismatch"],
    [{ ...manifest, payload: { ...payload, globalHash: "0123456789abcdee" } }, "invalid_signature"],
    [{ ...manifest, payload: { ...payload, claimedAt: "2020-01-01T00:00:00.000Z" } }, "invalid_signature"],
    [{ ...manifest, signature: otherSignature }, "invalid_signature"],
    [{ ...manifest, registrationId: otherId }, "id_mismatch"],
  ];
  for (const [tampered, code] of cases) assert.equal(await codeOf({ manifest: tampered }), code);
});

test("a validly signed bundle cannot bring its own grid; a signed policy stays metadata", async () => {
  const permissive = await signLegacyManifest(fingerprints, signer, { ...LEGACY_POLICY, meanColorMaxDelta: 255 });
  assert.equal(await codeOf({ manifest: permissive }), "valid");
  const { policy: _policy, ...stripped } = permissive.payload;
  assert.equal(await codeOf({ manifest: { ...permissive, payload: stripped } }), "invalid_signature");

  const coarse = await sign({ ...fingerprints, profile: supportedProfile(4), tiles: fingerprints.tiles.slice(0, 16) });
  assert.equal(await codeOf({ manifest: coarse }), "unsupported_profile");
});

test("duplicate keys are rejected at any depth, including escaped spellings", async () => {
  const text = serializeBundle({ manifest: await sign() });
  const duplicates = [
    text.replace('{"manifest":', '{"manifest":null,"manifest":'),
    text.replace('"index":0,', '"index":1,"index":0,'),
    text.replace('"index":0,', '"index":0,"\\u0069ndex":0,'),
  ];
  for (const duplicate of duplicates) {
    assert.notEqual(duplicate, text);
    const result = parseBundle(duplicate);
    assert.match(result.ok ? "" : result.error.message, /repeats a JSON key/);
  }
  // Braces, quotes and colons inside strings are not structure.
  assert.ok(parseBundle('{"manifest":{"a":"{\\"a\\":1}","b":["a","a"],"c":{"a":"}"}}}').ok);
});

test("rejects unsigned, malformed and oversized files", async () => {
  const manifest = await sign();
  const inputs: readonly string[] = [
    "",
    "{",
    "null",
    "[]",
    JSON.stringify(fingerprints),
    JSON.stringify({ manifest: fingerprints }),
    JSON.stringify(manifest),
    JSON.stringify({ manifest, extra: 1 }),
    JSON.stringify({ manifest, timestampEvidence: null }),
    serializeBundle({ manifest }) + " ".repeat(MAX_BUNDLE_BYTES),
  ];
  for (const input of inputs) assert.equal(await codeOf(input), "invalid_manifest", input.slice(0, 80));
});
