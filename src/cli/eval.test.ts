import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, mock, test } from "node:test";
import { fileURLToPath } from "node:url";
import { main } from "./eval.ts";
import type { EvaluationReport } from "./evaluate.ts";
import { classifyRegions } from "./metrics.ts";
import { csvCell } from "./report.ts";
import { encodePng, texture, tint, writeSmokeDataset } from "./smoke.ts";

const CLI = fileURLToPath(new URL("./eval.ts", import.meta.url));
let directory = "";

before(async () => {
  mock.method(console, "log", () => {});
  mock.method(console, "error", () => {});
  directory = await mkdtemp(join(tmpdir(), "ogproof-eval-"));
  await writeSmokeDataset(directory);
});
after(() => rm(directory, { recursive: true, force: true }));

/** Writes a dataset next to the smoke images and runs the CLI entry point on it. */
async function run(name: string, dataset: unknown, policy = join(directory, "policy.json")) {
  const file = join(directory, `${name}.json`);
  const out = join(directory, name);
  await writeFile(file, typeof dataset === "string" ? dataset : JSON.stringify(dataset));
  const code = await main(["--dataset", file, "--policy", policy, "--out", out]);
  const read = (output: string) => readFile(join(out, output), "utf8");
  return { code, out, read, report: async () => JSON.parse(await read("report.json")) as EvaluationReport };
}

const reference = (id: string, path: string, sourceId = id, split = "calibration") => ({ id, path, sourceId, split });
const dataset = (references: object[], queries: object[]) => ({
  schema: "ogproof-eval-dataset",
  version: 1,
  gridSize: 8,
  references,
  queries,
});

test("evaluates the smoke dataset and emits JSON, CSV and HTML", async () => {
  const result = await run("smoke", await readFile(join(directory, "dataset.json"), "utf8"));
  assert.equal(result.code, 0);
  const report = await result.report();

  const { calibration, evaluation } = report.splits;
  assert.deepEqual(calibration.retrieval, { total: 3, correct: 2, wrong: 0, missing: 0, ambiguous: 1, error: 0 });
  assert.deepEqual(evaluation.retrieval, { total: 3, correct: 3, wrong: 0, missing: 0, ambiguous: 0, error: 0 });
  assert.equal(evaluation.unrelated.rejected, 1);
  assert.equal(evaluation.annotations.unknownEditStatus, 1);
  for (const split of [calibration, evaluation]) {
    assert.deepEqual([split.falseAlerts.evaluated, split.falseAlerts.withAlert], [1, 0]);
    assert.deepEqual(
      [split.localization.hit, split.localization.missed, split.localization.falseFlag, split.localization.healthyRegions],
      [4, 0, 0, 60],
    );
  }

  const byId = new Map(report.queries.map((query) => [query.id, query]));
  const tie = byId.get("flat-tie")!;
  assert.deepEqual(tie.retrieval.tiedReferenceIds, ["ref-flat", "ref-flat-other"]);
  assert.equal(tie.retrieval.selectedReferenceId, "ref-flat");
  assert.equal(tie.comparison?.visual?.status, "inconclusive");
  assert.deepEqual(tie.comparison?.policy, report.provenance.policy);
  assert.equal(tie.regionTruth, null);
  assert.equal(byId.get("unrelated")!.comparison, null);
  assert.equal(
    byId.get("alpha-exact")!.comparison?.globalDistance,
    byId.get("alpha-exact")!.retrieval.candidates[0]!.globalDistance,
  );
  assert.ok(byId.get("alpha-exact")!.timing.decodeMs! > 0);
  assert.equal(report.provenance.decoder["jpeg-js"], "0.4.4");

  const csv = (await result.read("regions.csv")).trimEnd().split("\r\n");
  // Six compared queries of 64 regions, one row for the rejected query, one header.
  assert.equal(csv.length, 6 * 64 + 2);
  const html = await result.read("report.html");
  assert.match(html, /flat-tie/);
  assert.match(html, /not a general accuracy estimate/);
  assert.doesNotMatch(html, /<script|<img|<link|https?:/i);
});

test("counts failures, missing truth and bad annotations without hiding them", async () => {
  await writeFile(join(directory, "images/broken.png"), "not an image");
  await writeFile(join(directory, "images/alpha-wrong-tint.png"), encodePng(tint(texture(1), 0, 0, 64)));
  const alpha = (id: string, path: string, extra: object) => ({
    ...reference(id, path, "alpha"),
    expectedReferenceId: "alpha",
    ...extra,
  });
  const result = await run(
    "mixed",
    dataset(
      [reference("alpha", "images/alpha.png"), reference("dead", "images/broken.png")],
      [
        // The label points elsewhere: one region is missed and one healthy region is flagged.
        alpha("mislabeled", "images/alpha-wrong-tint.png", {
          edit: { status: "edited", boxes: [{ x: 0.5, y: 0.5, width: 0.125, height: 0.125 }] },
        }),
        alpha("false-alert", "images/alpha-wrong-tint.png", { edit: { status: "unedited" } }),
        alpha("lost", "images/unrelated.png", { edit: { status: "unedited" } }),
        alpha("somewhere", "images/alpha.png", { edit: { status: "edited" } }),
        alpha("corrupt", "images/broken.png", { edit: { status: "unedited" } }),
        alpha("absent", "images/nope.png", {}),
        reference("no-truth", "images/alpha.png", "other"),
        { ...reference("dead-copy", "images/alpha.png", "dead"), expectedReferenceId: "dead" },
      ],
    ),
  );

  assert.equal(result.code, 2);
  const report = await result.report();
  const metrics = report.splits.calibration;
  assert.equal(report.errorCount, 4);
  assert.equal(report.incompleteIndex, true);
  assert.deepEqual(metrics.retrieval, { total: 7, correct: 3, wrong: 0, missing: 1, ambiguous: 0, error: 3 });
  assert.equal(metrics.unlabeled, 1);
  assert.deepEqual(metrics.falseAlerts, {
    total: 3,
    retrievalFailures: 2,
    evaluated: 1,
    withAlert: 1,
    inconclusiveOnly: 0,
    clean: 0,
  });
  assert.deepEqual(
    [metrics.localization.hit, metrics.localization.missed, metrics.localization.falseFlag],
    [0, 1, 1],
  );
  assert.deepEqual(metrics.annotations, { unknownEditStatus: 2, editedWithoutBoxes: 1 });
  assert.equal(report.splits.evaluation.queries, 0);
  assert.match(await result.read("report.html"), /n\/a \(0 cases\)/);
  assert.match(await result.read("regions.csv"), /corrupt[^\n]*unsupported_image_format/);
  assert.doesNotMatch(await result.read("report.json"), new RegExp(directory));
});

test("escapes untrusted strings in HTML and CSV", async () => {
  const id = '<script>alert("x")</script>';
  const result = await run(
    "hostile",
    dataset(
      [reference(id, "images/alpha.png")],
      [{ ...reference('=HYPERLINK("u")', "images/alpha.png", id), expectedReferenceId: id }],
    ),
  );
  assert.equal(result.code, 0);
  const html = await result.read("report.html");
  assert.ok(!html.includes("<script"));
  assert.ok(html.includes("&#60;script&#62;"));
  assert.ok((await result.read("regions.csv")).includes(`"'=HYPERLINK(""u"")"`));
  for (const value of ["+1", "-1", "@a", "  =1", "\t=1"]) assert.ok(csvCell(value).startsWith("'"), value);
  assert.equal(csvCell(-1), "-1");
});

test("rejects split leakage and invalid configuration without writing a report", async () => {
  const query = (extra: object) => ({ ...reference("q", "images/alpha-copy.png", "a"), expectedReferenceId: "r", ...extra });
  const base = [reference("r", "images/alpha.png", "a")];
  const badPolicy = join(directory, "bad-policy.json");
  await writeFile(badPolicy, JSON.stringify({ globalMaxHamming: 10 }));
  const invalid: [string, unknown, string?][] = [
    ["shared-source", dataset(base, [query({ split: "evaluation" })])],
    [
      "same-bytes",
      dataset(base, [{ ...reference("q", "images/alpha-copy.png", "b", "evaluation"), expectedReferenceId: null }]),
    ],
    ["unrelated-same-source", dataset(base, [query({ expectedReferenceId: null })])],
    ["other-source", dataset(base, [query({ sourceId: "b" })])],
    ["unknown-expected", dataset(base, [query({ expectedReferenceId: "nope" })])],
    ["misspelled-field", dataset(base, [query({ edits: { status: "unedited" } })])],
    ["box-outside", dataset(base, [query({ edit: { status: "edited", boxes: [{ x: 0.9, y: 0, width: 0.5, height: 1 }] } })])],
    ["duplicate-id", dataset([...base, ...base], [query({})])],
    ["wrong-schema", { ...dataset(base, [query({})]), version: 2 }],
    ["bad-grid", { ...dataset(base, [query({})]), gridSize: 5 }],
    ["wrong-split", dataset(base, [query({ split: "training" })])],
    ["empty-queries", dataset(base, [])],
    ["missing-id", dataset(base, [query({ id: undefined })])],
    ["empty-path", dataset(base, [query({ path: "" })])],
    ["malformed-query", dataset(base, [[]])],
    ["unlabeled-edit", dataset(base, [query({ expectedReferenceId: undefined, edit: { status: "edited" } })])],
    ["unedited-boxes", dataset(base, [query({ edit: { status: "unedited", boxes: [] } })])],
    ["not-json", "{"],
    ["bad-policy-run", dataset(base, [query({})]), badPolicy],
  ];
  for (const [name, content, policy] of invalid) {
    const result = await run(name, content, policy);
    assert.equal(result.code, 1, name);
    assert.ok(!existsSync(result.out), name);
  }
});

test("exits nonzero with usage help when arguments are missing", () => {
  const child = spawnSync(process.execPath, [CLI, "--dataset", "x"], { encoding: "utf8" });
  assert.equal(child.status, 1);
  assert.match(child.stderr, /Usage:/);
});

test("marks only regions that an annotated box overlaps", () => {
  const regions = [0, 0.25, 0.5].map((x) => ({ box: { x, y: 0, width: 0.25, height: 0.25 } }));
  const truth = (box: { x: number; y: number; width: number; height: number }) =>
    classifyRegions({ status: "edited", boxes: [box] }, regions as unknown as Parameters<typeof classifyRegions>[1]);
  assert.deepEqual(truth({ x: 0.25, y: 0, width: 0.25, height: 0.25 }), ["unedited", "edited", "unedited"]);
  assert.deepEqual(truth({ x: 0.2, y: 0.1, width: 0.1, height: 0.1 }), ["edited", "edited", "unedited"]);
});

test("a wrong retrieval is excluded from localization and unrelated matches are counted separately", async () => {
  const result = await run("wrong-reference", dataset(
    [reference("alpha", "images/alpha.png"), reference("beta", "images/beta.png")],
    [
      {
        ...reference("wrong", "images/beta.png", "alpha"),
        expectedReferenceId: "alpha",
        edit: { status: "edited", boxes: [{ x: 0, y: 0, width: 1, height: 1 }] },
      },
      { ...reference("unrelated", "images/alpha.png", "other"), expectedReferenceId: null },
    ],
  ));
  assert.equal(result.code, 0);
  const report = await result.report();
  const { retrieval, localization, unrelated } = report.splits.calibration;
  assert.equal(retrieval.wrong, 1);
  assert.equal(unrelated.false_match, 1);
  assert.equal(localization.retrievalFailures, 1);
  assert.equal(localization.evaluated, 0);
  assert.equal(localization.missed, 0);
  assert.equal(report.queries[0]?.retrieval.selectedReferenceId, "beta");
  assert.ok(report.queries.every((query) => query.regionTruth === null));
});

test("flat copies count as inconclusive in both false alerts and localization", async () => {
  const copy = { ...reference("copy", "images/flat-copy.png", "flat"), expectedReferenceId: "flat" };
  const result = await run("flat", dataset(
    [reference("flat", "images/flat.png")],
    [
      { ...copy, edit: { status: "unedited" } },
      { ...copy, id: "edited", edit: { status: "edited", boxes: [{ x: 0, y: 0, width: 0.125, height: 0.125 }] } },
    ],
  ));
  assert.equal(result.code, 0);
  const { falseAlerts, localization } = (await result.report()).splits.calibration;
  assert.equal(falseAlerts.inconclusiveOnly, 1);
  assert.equal(falseAlerts.clean, 0);
  assert.equal(falseAlerts.withAlert, 0);
  assert.equal(localization.editedInconclusive, 1);
  assert.equal(localization.healthyInconclusive, 63);
  assert.equal(localization.missed, 0);
  assert.equal(localization.falseFlag, 0);
  assert.match(await result.read("regions.csv"), /edited_inconclusive/);
});

test("report output cannot overwrite either input file", async () => {
  const photo = join(directory, "images/flat.png");
  const inputs = {
    dataset: JSON.stringify(dataset(
      [reference("ref", photo)],
      [{ ...reference("copy", photo, "ref"), expectedReferenceId: "ref" }],
    )),
    policy: await readFile(join(directory, "policy.json"), "utf8"),
  };
  for (const input of ["dataset", "policy"] as const) {
    const out = await mkdtemp(join(directory, "collision-"));
    const paths = {
      dataset: join(out, input === "dataset" ? "report.json" : "dataset.json"),
      policy: join(out, input === "policy" ? "report.json" : "policy.json"),
    };
    await writeFile(paths.dataset, inputs.dataset);
    await writeFile(paths.policy, inputs.policy);
    const code = await main(["--dataset", paths.dataset, "--policy", paths.policy, "--out", out]);
    assert.equal(code, 1);
    assert.equal(await readFile(paths[input], "utf8"), inputs[input]);
    assert.ok(!existsSync(join(out, "regions.csv")));
    assert.ok(!existsSync(join(out, "report.html")));
  }
});
