// Compares the fingerprints the website computes in Chromium with the ones the CLI
// computes in Node, for the same files, and reports how far apart they are under
// a policy: the app policy, or --policy file.json. Needs a local Chromium;
// CHROMIUM=/path/to/chromium overrides the binary.
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import jpeg from "jpeg-js";
import pngjs from "pngjs";
import { createServer } from "vite";
import type { ComparisonPolicy, FingerprintSet } from "#contract";
import { compareVisualOnly, fingerprintImage } from "#engine";
import { decodeImageBytes } from "../src/cli/decode.ts";
import { APP_POLICY, APP_PROFILE } from "../src/web/app-config.ts";

const { values: options } = parseArgs({ options: { policy: { type: "string" } } });
const POLICY: ComparisonPolicy = options.policy
  ? (JSON.parse(await readFile(options.policy, "utf8")) as ComparisonPolicy)
  : APP_POLICY;
const PHOTOS = join(import.meta.dirname, "..", "demos", "photos");
const DEBUG_PORT = 9341;

interface Sample {
  readonly name: string;
  readonly bytes: Uint8Array;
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
  return { name: "original1-exif6.jpg (generated)", bytes: new Uint8Array(bytes) };
}

/** The PNG with an alpha ramp over the left half and a fully transparent band. */
function transparent(source: Uint8Array): Sample {
  const png = pngjs.PNG.sync.read(Buffer.from(source));
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const alpha = y < png.height / 8 ? 0 : x < png.width / 2 ? Math.round((255 * x) / (png.width / 2)) : 255;
      png.data[(y * png.width + x) * 4 + 3] = alpha;
    }
  }
  return { name: "ia1-alpha.png (generated)", bytes: new Uint8Array(pngjs.PNG.sync.write(png)) };
}

async function inNode(bytes: Uint8Array): Promise<FingerprintSet> {
  const decoded = await decodeImageBytes(bytes);
  if (!decoded.ok) throw new Error(decoded.error.message);
  const result = fingerprintImage({ image: decoded.value.image, profile: APP_PROFILE });
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

async function inChromium(list: readonly Sample[]): Promise<FingerprintSet[]> {
  const vite = await createServer({ configFile: join(import.meta.dirname, "..", "vite.config.ts"), server: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
  await vite.listen();
  const address = vite.httpServer!.address();
  if (!address || typeof address === "string") throw new Error("Vite did not report a port.");
  const profile = await mkdtemp(join(tmpdir(), "ogproof-parity-"));
  const chromium = spawn(
    process.env.CHROMIUM ?? "chromium",
    ["--headless=new", "--disable-gpu", `--user-data-dir=${profile}`, `--remote-debugging-port=${DEBUG_PORT}`, "about:blank"],
    { stdio: "ignore" },
  );
  try {
    const page = await connect();
    await page.call("Page.enable");
    await page.call("Page.navigate", { url: `http://127.0.0.1:${address.port}/` });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const results: FingerprintSet[] = [];
    for (const { name, bytes } of list) {
      const expression = `(async () => {
        const { computeFingerprint } = await import("/image-decoder.ts");
        const { APP_PROFILE } = await import("/app-config.ts");
        const bytes = Uint8Array.from(atob(${JSON.stringify(Buffer.from(bytes).toString("base64"))}), (c) => c.charCodeAt(0));
        return JSON.stringify(await computeFingerprint({ image: { bytes }, profile: APP_PROFILE }));
      })()`;
      const reply = await page.call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      const value = (reply as { result?: { value?: string } }).result?.value;
      if (typeof value !== "string") throw new Error(`Chromium returned no fingerprint for ${name}: ${JSON.stringify(reply)}`);
      const result = JSON.parse(value) as { ok: true; value: FingerprintSet } | { ok: false; error: { message: string } };
      if (!result.ok) throw new Error(`${name}: ${result.error.message}`);
      results.push(result.value);
    }
    page.close();
    return results;
  } finally {
    const exited = new Promise((resolve) => chromium.once("exit", resolve));
    chromium.kill();
    await exited;
    await vite.close();
    // Chromium's helper processes can still be writing the profile after the browser exits.
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

async function connect() {
  let url: string | undefined;
  for (let attempt = 0; attempt < 50 && !url; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    try {
      const targets = (await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
      url = targets.find((target) => target.type === "page")?.webSocketDebuggerUrl;
    } catch {
      // Chromium is still starting.
    }
  }
  if (!url) throw new Error("Chromium did not open a debugging target.");
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve);
    socket.addEventListener("error", reject);
  });
  let next = 0;
  const waiting = new Map<number, (value: unknown) => void>();
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(String(data)) as { id?: number; result?: unknown; error?: unknown };
    if (message.id !== undefined) waiting.get(message.id)?.(message.result ?? message.error);
  });
  return {
    call: (method: string, params: object = {}) =>
      new Promise<unknown>((resolve) => {
        const id = ++next;
        waiting.set(id, resolve);
        socket.send(JSON.stringify({ id, method, params }));
      }),
    close: () => socket.close(),
  };
}

function hamming(a: string, b: string): number {
  let value = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let count = 0;
  for (; value > 0n; value >>= 1n) count += Number(value & 1n);
  return count;
}

function flagged(query: FingerprintSet, reference: FingerprintSet): string {
  const result = compareVisualOnly({ query, reference, policy: POLICY });
  if (!result.ok) throw new Error(result.error.message);
  if (!result.value.visual) return `outside search (${result.value.globalDistance})`;
  const count = (status: string) => result.value.visual!.regions.filter((region) => region.status === status).length;
  return `${count("difference_detected")} / ${count("inconclusive")}`;
}

const list = await samples();
const browser = await inChromium(list);
console.log("| File | Identical | Global bits | Max region bits | Max mean / std delta | Flagged / inconclusive (web vs CLI reference) | (CLI vs web reference) |");
console.log("|---|---|---:|---:|---:|---:|---:|");
for (const [index, sample] of list.entries()) {
  const node = await inNode(sample.bytes);
  const web = browser[index]!;
  let structure = 0;
  let mean = 0;
  let std = 0;
  for (const [tile, ours] of node.tiles.entries()) {
    const theirs = web.tiles[tile]!;
    structure = Math.max(structure, hamming(ours.structureHash, theirs.structureHash));
    mean = Math.max(mean, ...ours.meanRgb.map((value, channel) => Math.abs(value - theirs.meanRgb[channel]!)));
    std = Math.max(std, ...ours.stdRgb.map((value, channel) => Math.abs(value - theirs.stdRgb[channel]!)));
  }
  const identical = JSON.stringify(node) === JSON.stringify(web) ? "yes" : "no";
  console.log(
    `| ${sample.name} | ${identical} | ${hamming(node.globalHash, web.globalHash)} | ${structure} | ${mean} / ${std} | ${flagged(web, node)} | ${flagged(node, web)} |`,
  );
}
console.log(`\nPolicy ${POLICY.id} v${POLICY.version}, grid ${APP_PROFILE.grid.size}x${APP_PROFILE.grid.size}.`);
