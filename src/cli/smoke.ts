// Generates a tiny synthetic dataset and runs the evaluation on it. It checks that
// the pipeline works; it is not calibration data and supports no accuracy claim.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import jpeg from "jpeg-js";
import pngjs from "pngjs";
import { main } from "./eval.ts";

const SIZE = 512;

export type Paint = (x: number, y: number) => readonly [number, number, number];

export function render(paint: Paint, width = SIZE, height = SIZE): Buffer {
  const data = Buffer.alloc(width * height * 4, 255);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set(paint(x, y), (y * width + x) * 4);
  }
  return data;
}

export function encodePng(paint: Paint, width = SIZE, height = SIZE): Buffer {
  return pngjs.PNG.sync.write({ width, height, data: render(paint, width, height) });
}

export function encodeJpeg(paint: Paint, quality: number, width = SIZE, height = SIZE): Buffer {
  return jpeg.encode({ width, height, data: render(paint, width, height) }, quality).data;
}

/** Seeded blocks with a finer pattern, so every region has structure. */
export function texture(seed: number): Paint {
  const noise = (x: number, y: number, c: number) => {
    let h = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263) ^ Math.imul(seed * 3 + c + 1, 2246822519);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return (h ^ (h >>> 16)) >>> 0;
  };
  return (x, y) => {
    const block = (c: number) =>
      40 + (noise(x >> 6, y >> 6, 0) % 130) + (noise(x >> 3, y >> 3, 1) % 50) + (noise(x >> 6, y >> 6, c + 2) % 30);
    return [block(0), block(1), block(2)];
  };
}

/** Tints a rectangle, leaving its luminance pattern mostly intact. */
export function tint(paint: Paint, left: number, top: number, side: number): Paint {
  return (x, y) => {
    const [r, g, b] = paint(x, y);
    const inside = x >= left && x < left + side && y >= top && y < top + side;
    return inside ? [Math.min(255, r + 60), g, Math.max(0, b - 60)] : [r, g, b];
  };
}

export const SMOKE_POLICY = {
  id: "ogproof-comparison",
  version: 1,
  decisionRule: "structure-or-color-v1",
  globalMaxHamming: 10,
  structureMaxHamming: 12,
  meanColorMaxDelta: 12,
  stdColorMaxDelta: 12,
  flatVarianceThreshold: 4,
};

/** Writes images, dataset.json and policy.json into the directory. */
export async function writeSmokeDataset(directory: string): Promise<void> {
  const alpha = texture(1);
  const beta = texture(2);
  const flat: Paint = () => [128, 128, 128];
  const flatOther: Paint = () => [60, 90, 160];
  const images: Record<string, Buffer> = {
    "alpha.png": encodePng(alpha),
    "beta.png": encodePng(beta),
    "flat.png": encodePng(flat),
    "flat-other.png": encodePng(flatOther),
    "alpha-copy.png": encodePng(alpha),
    "alpha-tint.png": encodePng(tint(alpha, 128, 192, 128)),
    "beta-recompressed.jpg": encodeJpeg(beta, 85),
    "beta-tint.png": encodePng(tint(beta, 320, 64, 128)),
    "unrelated.png": encodePng(texture(3)),
    "flat-copy.png": encodePng(flat),
    "beta-unlabeled.jpg": encodeJpeg(beta, 60),
  };
  const reference = (id: string, file: string, sourceId: string, split: string) => ({
    id,
    path: `images/${file}`,
    sourceId,
    split,
  });
  const query = (id: string, file: string, sourceId: string, split: string, extra: object) => ({
    ...reference(id, file, sourceId, split),
    ...extra,
  });
  const unedited = { edit: { status: "unedited" } };
  const edited = (x: number, y: number) => ({
    edit: { status: "edited", boxes: [{ x: x / SIZE, y: y / SIZE, width: 0.25, height: 0.25 }] },
  });

  const dataset = {
    schema: "ogproof-eval-dataset",
    version: 1,
    gridSize: 8,
    description: "Synthetic smoke test. Generated patterns, not photos; not calibration or scientific validation.",
    references: [
      reference("ref-alpha", "alpha.png", "alpha", "calibration"),
      reference("ref-beta", "beta.png", "beta", "evaluation"),
      reference("ref-flat", "flat.png", "flat", "calibration"),
      reference("ref-flat-other", "flat-other.png", "flat-other", "evaluation"),
    ],
    queries: [
      query("alpha-exact", "alpha-copy.png", "alpha", "calibration", { expectedReferenceId: "ref-alpha", variant: "exact copy", ...unedited }),
      query("alpha-color-edit", "alpha-tint.png", "alpha", "calibration", { expectedReferenceId: "ref-alpha", variant: "local color edit", ...edited(128, 192) }),
      query("flat-tie", "flat-copy.png", "flat", "calibration", { expectedReferenceId: "ref-flat", variant: "flat image, hash tie", ...unedited }),
      query("beta-jpeg", "beta-recompressed.jpg", "beta", "evaluation", { expectedReferenceId: "ref-beta", variant: "JPEG quality 85", ...unedited }),
      query("beta-color-edit", "beta-tint.png", "beta", "evaluation", { expectedReferenceId: "ref-beta", variant: "local color edit", ...edited(320, 64) }),
      query("unrelated", "unrelated.png", "gamma", "evaluation", { expectedReferenceId: null, variant: "unrelated pattern" }),
      query("beta-unlabeled-edit", "beta-unlabeled.jpg", "beta", "evaluation", { expectedReferenceId: "ref-beta", variant: "JPEG quality 60, edit label withheld" }),
    ],
  };

  await mkdir(join(directory, "images"), { recursive: true });
  for (const [name, bytes] of Object.entries(images)) await writeFile(join(directory, "images", name), bytes);
  await writeFile(join(directory, "dataset.json"), `${JSON.stringify(dataset, null, 2)}\n`);
  await writeFile(join(directory, "policy.json"), `${JSON.stringify(SMOKE_POLICY, null, 2)}\n`);
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { out: { type: "string", default: "dist/eval-smoke" } } });
  await writeSmokeDataset(values.out);
  process.exitCode = await main([
    "--dataset",
    join(values.out, "dataset.json"),
    "--policy",
    join(values.out, "policy.json"),
    "--out",
    join(values.out, "results"),
  ]);
}
