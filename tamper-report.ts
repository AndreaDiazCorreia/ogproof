// H3.3 · Pruebas de manipulación del manifiesto. Uso: node scripts/tamper-report.ts
import type { ComparisonPolicy, FingerprintSet, Manifest, TileDescriptor, VerificationContext } from "#contract";
import { createLocalSigner, createManifest, verifyManifest, computeMerkleRoot, decodeBase64Url, encodeBase64Url, supportedProfile } from "#registry";

const POLICY: ComparisonPolicy = {
  id: "ogproof-comparison", version: 1, decisionRule: "structure-or-color-v1",
  globalMaxHamming: 12, structureMaxHamming: 10, meanColorMaxDelta: 18.5, stdColorMaxDelta: 12, flatVarianceThreshold: 25,
};
const signer = createLocalSigner(new Uint8Array(32).fill(7));
const hash64 = (n: number) => ((n * 0x9e3779b1) >>> 0).toString(16).padStart(8, "0") + (n * 7919).toString(16).padStart(8, "0");
const tiles: TileDescriptor[] = Array.from({ length: 64 }, (_, i) => ({
  index: i, structureHash: hash64(i + 1), meanRgb: [i % 256, (i * 3) % 256, (i * 7) % 256], stdRgb: [i % 40, 5, 9], lumaVariance: i * 1.25,
}));
const fp: FingerprintSet = { profile: supportedProfile(8), globalHash: "0123456789abcdef", tiles };
const ctx = (over: Partial<VerificationContext> = {}): VerificationContext => ({ supportedProfile: supportedProfile(8), supportedPolicy: POLICY, ...over });
const flip = (h: string) => h.slice(0, -1) + (parseInt(h.slice(-1), 16) ^ 1).toString(16);

const created = await createManifest({ fingerprints: fp, policy: POLICY, signer, claimedAt: "2026-12-13T16:30:00.000Z" });
if (!created.ok) throw new Error(created.error.message);
const base: Manifest = created.value;
const wire = () => JSON.parse(JSON.stringify(base)) as Record<string, any>;

type Case = [string, string, (m: Record<string, any>) => void, Partial<VerificationContext>?];
const cases: Case[] = [
  ["1. Huella regional (1 bit, bloque 5)", "merkle_mismatch", m => (m.tiles[5].structureHash = flip(m.tiles[5].structureHash))],
  ["2. Descriptor de color (media G, bloque 9)", "merkle_mismatch", m => (m.tiles[9].meanRgb[1] ^= 1)],
  ["2b. Descriptor de color (desvío B, bloque 9)", "merkle_mismatch", m => (m.tiles[9].stdRgb[2] ^= 1)],
  ["3. Huella global (1 bit)", "invalid_signature", m => (m.payload.globalHash = flip(m.payload.globalHash))],
  ["4. Parámetro del perfil (ancho 512→513)", "unsupported_profile", m => (m.payload.profile.resize.width = 513)],
  ["4b. Cambio de grilla 8→4, con bloques y raíz recalculados", "invalid_signature", m => { m.payload.profile = supportedProfile(4); m.tiles = m.tiles.slice(0, 16); m.payload.merkleRoot = computeMerkleRoot(m.tiles); }, { supportedProfile: supportedProfile(4) }],
  ["5. Raíz de Merkle (reemplazada)", "merkle_mismatch", m => (m.payload.merkleRoot = flip(m.payload.merkleRoot))],
  ["5b. Bloque y raíz cambiados de forma coherente", "invalid_signature", m => { m.tiles[5].structureHash = flip(m.tiles[5].structureHash); m.payload.merkleRoot = computeMerkleRoot(m.tiles); }],
  ["6. Firma (1 byte)", "invalid_signature", m => { const b = decodeBase64Url(m.signature) as Uint8Array; b[100] = (b[100] as number) ^ 1; m.signature = encodeBase64Url(b); }],
  ["7. Identificador de registro", "id_mismatch", m => (m.registrationId = flip(m.registrationId))],
  ["8. Política (umbral 10→11)", "unsupported_policy", m => (m.payload.policy.structureMaxHamming = 11)],
  ["9. Fecha declarada (claimedAt)", "invalid_signature", m => (m.payload.claimedAt = "2026-12-13T16:30:00.001Z")],
];

const control = await verifyManifest({ manifest: wire(), context: ctx() });
console.log(`CONTROL (sin alterar): ${control.ok ? "ACEPTADO ✔ (debe ser aceptado)" : "RECHAZADO ✘ " + control.error.code}\n`);
let blocking = 0;
console.log("Caso".padEnd(62), "Esperado".padEnd(22), "Obtenido".padEnd(22), "Resultado");
for (const [name, expected, tamper, over] of cases) {
  const m = wire(); tamper(m);
  const r = await verifyManifest({ manifest: m, context: ctx(over) });
  const got = r.ok ? "ACEPTADO" : r.error.code;
  const ok = !r.ok && got === expected;
  if (r.ok) blocking++;
  console.log(name.padEnd(62), expected.padEnd(22), got.padEnd(22), ok ? "✔ rechazado" : r.ok ? "✘ BLOQUEANTE: no se rechazó" : "≠ rechazado con otro código");
}
console.log(blocking === 0 ? "\nNingún caso pasó la verificación. Sin bloqueantes." : `\n${blocking} caso(s) BLOQUEANTE(S): reportar a Coder 2 con el archivo.`);
process.exit(blocking === 0 && control.ok ? 0 : 1);
