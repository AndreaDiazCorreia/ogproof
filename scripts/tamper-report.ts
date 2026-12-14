import { createLocalSigner, createManifest, supportedProfile, verifyManifest } from "#registry";
import { fingerprints, TAMPER_CASES } from "../tests/fixtures/manifests.ts";

const created = await createManifest({
  fingerprints: fingerprints(),
  signer: createLocalSigner(new Uint8Array(32).fill(7)),
  claimedAt: "2026-12-13T16:30:00.000Z",
});
if (!created.ok) throw new Error(created.error.message);

const context = { supportedProfile: supportedProfile(8) };
const control = await verifyManifest({ manifest: created.value, context });
if (!control.ok) throw new Error(control.error.message);

console.log("Case".padEnd(48), "Expected".padEnd(22), "Observed");
for (const [name, tamper, expected, overrides] of TAMPER_CASES) {
  const manifest = structuredClone(created.value);
  tamper(manifest);
  const result = await verifyManifest({ manifest, context: { ...context, ...overrides } });
  const observed = result.ok ? "accepted" : result.error.code;
  console.log(name.padEnd(48), expected.padEnd(22), observed);
  if (observed !== expected) process.exitCode = 1;
}
