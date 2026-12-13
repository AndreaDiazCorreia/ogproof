// Bundles a demo and the engine into one HTML file for file:// use.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "vite";

// Blocks all network access from the standalone file.
const POLICY =
  "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = new URL("../src/web/", import.meta.url);

/** Tells a page that uses the index server that this build has none. */
const OFFLINE_MARKER = '<meta name="ogproof-build" content="standalone" />';

/** Builds src/web/<name>.html and its entry script, <name>.ts by default, into demos/<output>. */
export async function buildStandaloneDemo(
  name: string,
  output: string,
  globalName: string,
  entry: string = `${name}.ts`,
  { markOffline = false }: { readonly markOffline?: boolean } = {},
): Promise<void> {
  const entryTag = `<script type="module" src="./${entry.split("/").pop()}"></script>`;
  const target = new URL(`../demos/${output}`, import.meta.url);

  const result = await build({
    configFile: false,
    root,
    publicDir: false,
    logLevel: "warn",
    // Library builds keep process.env.NODE_ENV for their consumers; this file is the consumer.
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      write: false,
      minify: false,
      lib: {
        entry: fileURLToPath(new URL(entry, source)),
        formats: ["iife"],
        name: globalName,
      },
    },
  });

  const files = [result].flat().flatMap((item) => ("output" in item ? item.output : []));
  const chunks = files.filter((file) => file.type === "chunk");
  const styles = files.flatMap((file) => (file.type === "asset" && file.fileName.endsWith(".css") ? [file] : []));
  const [bundle] = chunks;
  if (chunks.length !== 1 || bundle?.type !== "chunk" || files.length !== chunks.length + styles.length) {
    throw new Error(`Expected ${name} to build into exactly one script and its styles.`);
  }
  const css = styles.map(({ source }) => (typeof source === "string" ? source : new TextDecoder().decode(source)));

  const template = await readFile(new URL(`${name}.html`, source), "utf8");
  if (!template.includes(entryTag) || !template.includes('<meta charset="UTF-8" />') || !template.includes("</head>")) {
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
    .replace("</head>", () => css.map((style) => `<style>\n${style.replaceAll("</style", "<\\/style")}</style>\n`).join("") + "</head>")
    .replace(entryTag, () => `<script>\n${script}</script>`);

  await mkdir(new URL(".", target), { recursive: true });
  await writeFile(target, html);
  console.log(`Wrote demos/${output} (${Math.round(html.length / 1024)} kB)`);
}
