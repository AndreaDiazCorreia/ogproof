// Bundles the normalization demo and the engine into one HTML file for file:// use.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const ENTRY_TAG = '<script type="module" src="./normalization-demo.ts"></script>';
// Blocks all network access from the standalone file.
const POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = new URL("../src/web/", import.meta.url);
const target = new URL("../demos/h1-3-normalization.html", import.meta.url);

const result = await build({
  configFile: false,
  root,
  publicDir: false,
  logLevel: "warn",
  build: {
    write: false,
    minify: false,
    lib: {
      entry: fileURLToPath(new URL("normalization-demo.ts", source)),
      formats: ["iife"],
      name: "ogproofNormalizationDemo",
    },
  },
});

const files = [result].flat().flatMap((item) => ("output" in item ? item.output : []));
const [bundle] = files;
if (files.length !== 1 || bundle?.type !== "chunk") {
  throw new Error("Expected the demo to build into exactly one script.");
}

const template = await readFile(new URL("normalization-demo.html", source), "utf8");
if (!template.includes(ENTRY_TAG) || !template.includes('<meta charset="UTF-8" />')) {
  throw new Error("The demo template no longer has the expected tags.");
}
const script = bundle.code.replaceAll("</script", "<\\/script");
// Replacer functions keep "$" sequences in the bundle literal.
const html = template
  .replace(
    '<meta charset="UTF-8" />',
    () => `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${POLICY}" />`,
  )
  .replace(ENTRY_TAG, () => `<script>\n${script}</script>`);

await mkdir(new URL(".", target), { recursive: true });
await writeFile(target, html);
console.log(`Wrote demos/h1-3-normalization.html (${Math.round(html.length / 1024)} kB)`);
