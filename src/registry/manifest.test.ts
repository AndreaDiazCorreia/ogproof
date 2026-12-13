import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes } from "@noble/hashes/utils.js";
import type {
  ErrorCode,
  FingerprintSet,
  GridSize,
  Manifest,
  Result,
  TileDescriptor,
  VerificationContext,
} from "#contract";
import { decodeBase64Url, encodeBase64Url } from "./encoding.ts";
import { canonicalize } from "./jcs.ts";
import { createLocalSigner, generateSigningSeed } from "./keys.ts";
import { LEGACY_POLICY, signLegacyManifest } from "./legacy-manifest.fixture.ts";
import { checkManifestIntegrity, computeRegistrationId, createManifest, verifyManifest } from "./manifest.ts";
import { computeMerkleRoot } from "./merkle.ts";
import { supportedProfile } from "./validation.ts";

const SEED = new Uint8Array(32).fill(42);
const SIGNER = createLocalSigner(SEED);
const CLAIMED_AT = "2026-12-13T16:30:00.000Z";

function hash64(seed: number): string {
  return ((seed * 0x9e3779b1) >>> 0).toString(16).padStart(8, "0") + (seed * 7919).toString(16).padStart(8, "0");
}

function fingerprints(size: GridSize = 8): FingerprintSet {
  const tiles: TileDescriptor[] = Array.from({ length: size * size }, (_, index) => ({
    index,
    structureHash: hash64(index + 1),
    meanRgb: [index % 256, (index * 3) % 256, (index * 7) % 256],
    stdRgb: [index % 40, 5, 9],
    lumaVariance: index * 1.25,
  }));
  return { profile: supportedProfile(size), globalHash: "0123456789abcdef", tiles };
}

function context(overrides: Partial<VerificationContext> = {}): VerificationContext {
  return { supportedProfile: supportedProfile(8), ...overrides };
}

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) assert.fail(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function errorCode<T>(result: Result<T>): ErrorCode | "ok" {
  return result.ok ? "ok" : result.error.code;
}

async function signed(): Promise<Manifest> {
  return unwrap(await createManifest({ fingerprints: fingerprints(), signer: SIGNER, claimedAt: CLAIMED_AT }));
}

const legacy = () => signLegacyManifest(fingerprints(), SIGNER, LEGACY_POLICY, CLAIMED_AT);

/** A JSON round trip, as a manifest arrives from the network. */
function wire(manifest: Manifest): Record<string, any> {
  return JSON.parse(JSON.stringify(manifest)) as Record<string, any>;
}

function flipHexBit(hex: string): string {
  const last = Number.parseInt(hex.slice(-1), 16) ^ 1;
  return hex.slice(0, -1) + last.toString(16);
}

describe("createManifest", () => {
  it("produces a manifest that verifies, with the id derived from the signed envelope", async () => {
    const manifest = await signed();
    assert.match(manifest.registrationId, /^[0-9a-f]{64}$/);
    assert.equal(manifest.payload.claimedAt, CLAIMED_AT);
    assert.deepEqual(Object.keys(manifest.payload), [
      "format", "profile", "globalHash", "merkleRoot", "signatureAlgorithm", "publicKey", "claimedAt",
    ]);
    assert.equal(decodeBase64Url(manifest.signature)?.length, 2420);
    const expectedId = bytesToHex(sha256(new TextEncoder().encode(canonicalize({ payload: manifest.payload, signature: manifest.signature }))));
    assert.equal(manifest.registrationId, expectedId);
    const verification = unwrap(await verifyManifest({ manifest: wire(manifest), context: context() }));
    assert.equal(verification.reference.integrity, "valid");
    assert.deepEqual(verification.timestamp, { status: "not_checked", reason: "no_evidence" });
  });

  it("omits claimedAt when it is not given", async () => {
    const manifest = unwrap(await createManifest({ fingerprints: fingerprints(), signer: SIGNER }));
    assert.equal("claimedAt" in manifest.payload, false);
    assert.equal(errorCode(await verifyManifest({ manifest: wire(manifest), context: context() })), "ok");
  });

  it("keeps the same id for a persisted manifest across retries", async () => {
    const manifest = await signed();
    const stored = wire(manifest);
    assert.equal(computeRegistrationId(stored as Manifest), manifest.registrationId);
    const again = unwrap(await verifyManifest({ manifest: stored, context: context() }));
    assert.equal(again.reference.manifest.registrationId, manifest.registrationId);
  });

  it("supports every grid size", async () => {
    for (const size of [4, 8, 16] as const) {
      const manifest = unwrap(await createManifest({ fingerprints: fingerprints(size), signer: SIGNER }));
      assert.equal(manifest.tiles.length, size * size);
      const result = await verifyManifest({ manifest: wire(manifest), context: context({ supportedProfile: supportedProfile(size) }) });
      assert.equal(errorCode(result), "ok");
    }
  });

  it("rejects a signer whose signature does not match its public key", async () => {
    const other = createLocalSigner(generateSigningSeed());
    const mismatched = { ...SIGNER, sign: other.sign };
    const result = await createManifest({ fingerprints: fingerprints(), signer: mismatched });
    assert.equal(errorCode(result), "signing_failed");
  });

  it("reports a throwing signer as signing_failed", async () => {
    const failing = { ...SIGNER, sign: async () => Promise.reject(new Error("locked")) };
    assert.equal(errorCode(await createManifest({ fingerprints: fingerprints(), signer: failing })), "signing_failed");
  });

  it("rejects invalid fingerprints and claimedAt", async () => {
    const shortTiles = { ...fingerprints(), tiles: fingerprints().tiles.slice(1) };
    assert.equal(errorCode(await createManifest({ fingerprints: shortTiles, signer: SIGNER })), "invalid_fingerprint");
    const result = await createManifest({ fingerprints: fingerprints(), signer: SIGNER, claimedAt: "2026-12-13T16:30:00Z" });
    assert.equal(errorCode(result), "invalid_manifest");
  });
});

describe("manifests signed with a historical policy", () => {
  it("verify with the same canonical bytes and id", async () => {
    const manifest = await legacy();
    const verified = unwrap(await verifyManifest({ manifest: wire(manifest), context: context() }));
    const read = verified.reference.manifest;
    assert.equal(canonicalize(read), canonicalize(manifest));
    assert.equal(JSON.stringify(read), JSON.stringify(manifest));
    assert.deepEqual(read.payload.policy, LEGACY_POLICY);
    assert.equal(computeRegistrationId(read), manifest.registrationId);
    assert.equal(errorCode(checkManifestIntegrity(wire(manifest))), "ok");
  });

  it("verify whatever values that policy holds", async () => {
    for (const policy of [
      { ...LEGACY_POLICY, meanColorMaxDelta: 255 },
      { ...LEGACY_POLICY, version: 7, globalMaxHamming: 0 },
    ]) {
      const manifest = await signLegacyManifest(fingerprints(), SIGNER, policy);
      assert.equal(errorCode(await verifyManifest({ manifest: wire(manifest), context: context() })), "ok");
    }
  });

  const cases: [string, (m: Record<string, any>) => void, ErrorCode][] = [
    ["a changed policy value", (m) => (m.payload.policy.structureMaxHamming = 11), "invalid_signature"],
    ["a removed policy", (m) => delete m.payload.policy, "invalid_signature"],
    ["an out-of-range policy", (m) => (m.payload.policy.structureMaxHamming = 65), "unsupported_policy"],
    ["a policy with an extra field", (m) => (m.payload.policy.extra = 1), "unsupported_policy"],
    ["a null policy", (m) => (m.payload.policy = null), "invalid_manifest"],
    ["a regional fingerprint", (m) => (m.tiles[5].structureHash = flipHexBit(m.tiles[5].structureHash)), "merkle_mismatch"],
    ["the registration id", (m) => (m.registrationId = flipHexBit(m.registrationId)), "id_mismatch"],
  ];

  for (const [name, tamper, expected] of cases) {
    it(`reject ${name}`, async () => {
      const manifest = wire(await legacy());
      tamper(manifest);
      assert.equal(errorCode(await verifyManifest({ manifest, context: context() })), expected);
      assert.equal(errorCode(checkManifestIntegrity(manifest)), expected);
    });
  }
});

describe("verifyManifest tamper detection", () => {
  const cases: [string, (m: Record<string, any>) => void, ErrorCode][] = [
    ["one bit of a regional fingerprint", (m) => (m.tiles[5].structureHash = flipHexBit(m.tiles[5].structureHash)), "merkle_mismatch"],
    ["a mean color descriptor", (m) => (m.tiles[9].meanRgb[1] ^= 1), "merkle_mismatch"],
    ["a std color descriptor", (m) => (m.tiles[9].stdRgb[2] ^= 1), "merkle_mismatch"],
    ["a luma variance", (m) => (m.tiles[3].lumaVariance += 0.25), "merkle_mismatch"],
    ["one bit of the global fingerprint", (m) => (m.payload.globalHash = flipHexBit(m.payload.globalHash)), "invalid_signature"],
    ["the merkle root", (m) => (m.payload.merkleRoot = computeMerkleRoot(m.tiles.map((t: TileDescriptor) => ({ ...t, lumaVariance: 0 })))), "merkle_mismatch"],
    ["claimedAt", (m) => (m.payload.claimedAt = "2026-12-13T16:30:00.001Z"), "invalid_signature"],
    ["the signature", (m) => {
      const bytes = decodeBase64Url(m.signature) as Uint8Array;
      bytes[100] = (bytes[100] as number) ^ 1;
      m.signature = encodeBase64Url(bytes);
    }, "invalid_signature"],
    ["the registration id", (m) => (m.registrationId = flipHexBit(m.registrationId)), "id_mismatch"],
    ["a profile parameter", (m) => (m.payload.profile.resize.width = 513), "unsupported_profile"],
    ["a policy added after signing", (m) => (m.payload.policy = { ...LEGACY_POLICY }), "invalid_signature"],
  ];

  for (const [name, tamper, expected] of cases) {
    it(`rejects a change to ${name}`, async () => {
      const manifest = wire(await signed());
      tamper(manifest);
      assert.equal(errorCode(await verifyManifest({ manifest, context: context() })), expected);
    });
  }

  it("rejects a profile change even when the verifier supports the changed profile", async () => {
    const manifest = wire(await signed());
    manifest.payload.profile = supportedProfile(4);
    manifest.tiles = manifest.tiles.slice(0, 16);
    manifest.payload.merkleRoot = computeMerkleRoot(manifest.tiles);
    const result = await verifyManifest({ manifest, context: context({ supportedProfile: supportedProfile(4) }) });
    assert.equal(errorCode(result), "invalid_signature");
  });

  it("rejects a manifest signed by a different key under the original public key", async () => {
    const manifest = wire(await signed());
    const forger = unwrap(await createManifest({ fingerprints: fingerprints(), signer: createLocalSigner(generateSigningSeed()) }));
    manifest.signature = forger.signature;
    assert.equal(errorCode(await verifyManifest({ manifest, context: context() })), "invalid_signature");
  });
});

describe("verifyManifest structure", () => {
  const cases: [string, (m: Record<string, any>) => void][] = [
    ["out-of-order tiles", (m) => ([m.tiles[0], m.tiles[1]] = [m.tiles[1], m.tiles[0]])],
    ["a missing tile", (m) => m.tiles.pop()],
    ["a duplicated tile", (m) => (m.tiles[1] = m.tiles[0])],
    ["an unexpected manifest field", (m) => (m.integrity = "valid")],
    ["an unexpected payload field", (m) => (m.payload.extra = 1)],
    ["null instead of an omitted claimedAt", (m) => (m.payload.claimedAt = null)],
    ["a string where a number belongs", (m) => (m.tiles[0].lumaVariance = "0")],
    ["uppercase hex", (m) => (m.payload.globalHash = m.payload.globalHash.toUpperCase())],
    ["padded base64url", (m) => (m.signature = `${m.signature}==`)],
    ["a missing signature", (m) => delete m.signature],
  ];

  for (const [name, change] of cases) {
    it(`rejects ${name}`, async () => {
      const manifest = wire(await signed());
      change(manifest);
      assert.equal(errorCode(await verifyManifest({ manifest, context: context() })), "invalid_manifest");
    });
  }

  it("rejects a signed payload on its own", async () => {
    const { payload } = await signed();
    assert.equal(errorCode(await verifyManifest({ manifest: payload, context: context() })), "invalid_manifest");
  });

  it("rejects non-objects", async () => {
    for (const manifest of [null, "manifest", 42, []]) {
      assert.equal(errorCode(await verifyManifest({ manifest, context: context() })), "invalid_manifest");
    }
  });
});

describe("verifyManifest timestamp", () => {
  const evidence = { format: "opentimestamps", proof: encodeBase64Url(Uint8Array.of(1, 2, 3)) };

  it("is not_checked without a verifier", async () => {
    const result = unwrap(await verifyManifest({ manifest: wire(await signed()), timestampEvidence: evidence, context: context() }));
    assert.deepEqual(result.timestamp, { status: "not_checked", reason: "verification_unavailable" });
  });

  it("passes the registration id as the expected digest", async () => {
    const manifest = await signed();
    let expectedDigest = "";
    const result = unwrap(
      await verifyManifest({
        manifest: wire(manifest),
        timestampEvidence: evidence,
        context: context({
          verifyTimestamp: async (input) => {
            expectedDigest = input.expectedDigest;
            return { status: "pending" };
          },
        }),
      }),
    );
    assert.equal(expectedDigest, manifest.registrationId);
    assert.deepEqual(result.timestamp, { status: "pending" });
  });

  it("maps a throwing verifier to verification_unavailable", async () => {
    const result = unwrap(
      await verifyManifest({
        manifest: wire(await signed()),
        timestampEvidence: evidence,
        context: context({ verifyTimestamp: async () => Promise.reject(new Error("offline")) }),
      }),
    );
    assert.deepEqual(result.timestamp, { status: "not_checked", reason: "verification_unavailable" });
  });

  it("reports malformed evidence without failing the manifest", async () => {
    const result = unwrap(
      await verifyManifest({ manifest: wire(await signed()), timestampEvidence: { format: "opentimestamps" }, context: context() }),
    );
    assert.equal(result.timestamp.status, "error");
  });
});

describe("computeMerkleRoot", () => {
  it("uses 0x00 leaf and 0x01 node prefixes", () => {
    const tiles = fingerprints(4).tiles;
    let level = tiles.map((tile) => sha256(concatBytes(Uint8Array.of(0), new TextEncoder().encode(canonicalize(tile)))));
    while (level.length > 1) {
      level = Array.from({ length: level.length / 2 }, (_, i) =>
        sha256(concatBytes(Uint8Array.of(1), level[2 * i] as Uint8Array, level[2 * i + 1] as Uint8Array)),
      );
    }
    assert.equal(computeMerkleRoot(tiles), bytesToHex(level[0] as Uint8Array));
  });
});
