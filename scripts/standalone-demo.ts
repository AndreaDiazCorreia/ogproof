// Bundles a demo and the engine into one HTML file for file:// use.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "vite";

// Blocks all network access from the standalone file.
const POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = new URL("../src/web/", import.meta.url);

/** Tells a page that uses the index server that this build has none. */
const OFFLINE_MARKER = '<meta name="ogproof-build" content="standalone" />';

/** Builds src/web/<name>.html and its <entry>.ts into demos/<output>. */
export async function buildStandaloneDemo(
  name: string,
  output: string,
  globalName: string,
  entry: string = name,
  { markOffline = false }: { readonly markOffline?: boolean } = {},
): Promise<void> {
  const entryTag = `<script type="module" src="./${entry}.ts"></script>`;
  const target = new URL(`../demos/${output}`, import.meta.url);

  const result = await build({
    configFile: false,
    root,
    publicDir: false,
    logLevel: "warn",
    build: {
      write: false,
      minify: false,
      lib: {
        entry: fileURLToPath(new URL(`${entry}.ts`, source)),
        formats: ["iife"],
        name: globalName,
      },
    },
  });

  const files = [result].flat().flatMap((item) => ("output" in item ? item.output : []));
  const [bundle] = files;
  if (files.length !== 1 || bundle?.type !== "chunk") {
    throw new Error(`Expected ${name} to build into exactly one script.`);
  }

  const template = await readFile(new URL(`${name}.html`, source), "utf8");
  if (!template.includes(entryTag) || !template.includes('<meta charset="UTF-8" />')) {
    throw new Error(`The ${name} template no longer has the expected tags.`);
  }
  const script = bundle.code.replaceAll("</script", "<\\/script");
  // Replacer functions keep "$" sequences in the bundle literal.
  const html = template
    .replace(
      '<meta charset="UTF-8" />',
      () =>
        `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${POLICY}" />` +
        (markOffline ? `\n    ${OFFLINE_MARKER}` : ""),
    )
    .replace(entryTag, () => `<script>\n${script}</script>`);

  await mkdir(new URL(".", target), { recursive: true });
  await writeFile(target, html);
  console.log(`Wrote demos/${output} (${Math.round(html.length / 1024)} kB)`);
}
