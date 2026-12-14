// Compares the fingerprints the website computes in Chromium with the ones the CLI
// computes in Node, for the same files. Each side is signed as a reference and the
// other is compared against it the way the Verify screen does, under the app policy
// or --policy file.json. --export dir writes the files, to repeat the check from
// another device. Needs a local Chromium; CHROMIUM=/path/to/chromium overrides it.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import jpeg from "jpeg-js";
import pngjs from "pngjs";
import { withChromium } from "./chromium.ts";
import type { ComparisonPolicy, FingerprintSet, VerifiedReference } from "#contract";
import { fingerprintImage, inspectRegions, validatePolicy } from "#engine";
import type { RegionalInspection } from "#engine";
import { createManifest, verifyManifest } from "#registry";
import { decodeImageBytes } from "../src/cli/decode.ts";
import { APP_POLICY, APP_PROFILE } from "../src/web/config/app-config.ts";
import { loadDeviceKey } from "../src/web/device/key-store.ts";

const PHOTOS = join(import.meta.dirname, "..", "demos", "photos");

interface Sample {
  readonly name: string;
  readonly bytes: Uint8Array;
}

async function readPolicy(path: string | undefined): Promise<ComparisonPolicy> {
  if (!path) return APP_POLICY;
  const checked = validatePolicy(JSON.parse(await readFile(path, "utf8")));
  if (!checked.ok) throw new Error(`${path}: ${checked.error.message}`);
  return checked.value;
}

async function samples(): Promise<Sample[]> {
  const read = async (name: string) => ({ name, bytes: new Uint8Array(await readFile(join(PHOTOS, name))) });
  const files = await Promise.all(
    ["original1.jpg", "original1-compressed.jpg", "ia1.png", "ia1-compressed.jpg"].map(read),
  );
  return [...files, rotated(files[0]!.bytes), transparent(files[2]!.bytes)];
}

/** The original stored on its side with EXIF orientation 6, so it displays upright. */
function rotated(source: Uint8Array): Sample {
  const upright = jpeg.decode(source, { useTArray: true, formatAsRGBA: true });
  const width = upright.height;
  const height = upright.width;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (x * upright.width + (upright.width - 1 - y)) * 4;
      data.set(upright.data.subarray(from, from + 4), (y * width + x) * 4);
    }
  }
  const encoded = Buffer.from(jpeg.encode({ width, height, data }, 90).data);
  const tiff = Buffer.alloc(26);
  tiff.write("II", 0, "latin1");
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x0112, 10);
  tiff.writeUInt16LE(3, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt16LE(6, 18);
  const payload = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const header = Buffer.from([0xff, 0xe1, 0, 0]);
  header.writeUInt16BE(payload.length + 2, 2);
  const bytes = Buffer.concat([encoded.subarray(0, 2), header, payload, encoded.subarray(2)]);
  return { name: "original1-exif6.jpg", bytes: new Uint8Array(bytes) };
}

/** The PNG with an alpha ramp over the left half and a fully transparent top band. */
function transparent(source: Uint8Array): Sample {
  const png = pngjs.PNG.sync.read(Buffer.from(source));
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const alpha = y < png.height / 8 ? 0 : x < png.width / 2 ? Math.round((255 * x) / (png.width / 2)) : 255;
      png.data[(y * png.width + x) * 4 + 3] = alpha;
    }
  }
  return { name: "ia1-alpha.png", bytes: new Uint8Array(pngjs.PNG.sync.write(png)) };
}

async function inNode(bytes: Uint8Array): Promise<FingerprintSet> {
  const decoded = await decodeImageBytes(bytes);
  if (!decoded.ok) throw new Error(decoded.error.message);
  const result = fingerprintImage({ image: decoded.value.image, profile: APP_PROFILE });
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

async function inChromium(list: readonly Sample[]): Promise<FingerprintSet[]> {
  return withChromium(async (page) => {
    const results: FingerprintSet[] = [];
    for (const { name, bytes } of list) {
      const value = await page.evaluate(`(async () => {
        const { computeFingerprint } = await import("/device/image-decoder.ts");
        const { APP_PROFILE } = await import("/config/app-config.ts");
        const bytes = Uint8Array.from(atob(${JSON.stringify(Buffer.from(bytes).toString("base64"))}), (c) => c.charCodeAt(0));
        return JSON.stringify(await computeFingerprint({ image: { bytes }, profile: APP_PROFILE }));
      })()`);
      if (typeof value !== "string") throw new Error(`Chromium returned no fingerprint for ${name}.`);
      const result = JSON.parse(value) as { ok: true; value: FingerprintSet } | { ok: false; error: { message: string } };
      if (!result.ok) throw new Error(`${name}: ${result.error.message}`);
      results.push(result.value);
    }
    return results;
  });
}

/** Signs and verifies the fingerprints as a reference, as if registered on that side. */
async function asReference(fingerprints: FingerprintSet): Promise<VerifiedReference> {
  const key = await loadDeviceKey(undefined);
  const manifest = await createManifest({ fingerprints, signer: key.signer });
  if (!manifest.ok) throw new Error(manifest.error.message);
  const verified = await verifyManifest({ manifest: manifest.value, context: { supportedProfile: APP_PROFILE } });
  if (!verified.ok) throw new Error(verified.error.message);
  return verified.value.reference;
}

async function inspect(query: FingerprintSet, reference: FingerprintSet, policy: ComparisonPolicy): Promise<RegionalInspection> {
  const result = inspectRegions({ query, reference: await asReference(reference), policy });
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

function counts({ regions }: RegionalInspection): string {
  const count = (status: string) => regions.filter((region) => region.status === status).length;
  return `${count("difference_detected")} / ${count("inconclusive")}`;
}

export async function checkParity(args: string[]): Promise<string[]> {
  const { values: options } = parseArgs({ args, options: { policy: { type: "string" }, export: { type: "string" } } });
  const policy = await readPolicy(options.policy);
  const list = await samples();
  if (options.export) {
    await mkdir(options.export, { recursive: true });
    const taken = (await readdir(options.export)).filter((name) => list.some((sample) => sample.name === name));
    if (taken.length > 0) throw new Error(`${options.export} already holds ${taken.join(", ")}. Nothing was written.`);
    // wx still refuses a file created meanwhile instead of replacing it.
    for (const { name, bytes } of list) await writeFile(join(options.export, name), bytes, { flag: "wx" });
    console.log(`Wrote ${list.length} files to ${options.export}.\n`);
  }
  const browser = await inChromium(list);
  const differences: string[] = [];
  console.log(
    "| File | Identical | Global bits | Max region bits | Max reliable region bits | Max mean / std delta | Web vs CLI reference | CLI vs web reference |",
  );
  console.log("| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const [index, sample] of list.entries()) {
    const node = await inNode(sample.bytes);
    const web = browser[index]!;
    const webQuery = await inspect(web, node, policy);
    const nodeQuery = await inspect(node, web, policy);
    if ([webQuery, nodeQuery].some((result) => result.status === "differences_detected")) differences.push(sample.name);
    type Region = RegionalInspection["regions"][number];
    const max = (pick: (region: Region) => number, regions: readonly Region[] = webQuery.regions) =>
      Math.max(0, ...regions.map(pick));
    const reliable = webQuery.regions.filter((region) => region.structureReliable);
    console.log(
      `| ${sample.name} | ${webQuery.fingerprintsEqual ? "yes" : "no"} | ${webQuery.globalDistance} | ` +
        `${max((region) => region.structureDistance)} | ${max((region) => region.structureDistance, reliable)} | ` +
        `${max((region) => region.meanColorDistance)} / ${max((region) => region.stdColorDistance)} | ` +
        `${counts(webQuery)} | ${counts(nodeQuery)} |`,
    );
  }
  console.log(
    `\nRegions: difference detected / inconclusive, of ${APP_PROFILE.grid.size ** 2}. Policy ${policy.id} v${policy.version}.`,
  );
  return differences;
}

if (import.meta.main) await checkParity(process.argv.slice(2));
