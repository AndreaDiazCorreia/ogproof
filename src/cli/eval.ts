// Offline evaluation runner. Usage and schema: docs/evaluation.md.
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { SPLITS } from "./dataset.ts";
import { ConfigError } from "./errors.ts";
import { runEvaluation } from "./evaluate.ts";
import type { EvaluationReport } from "./evaluate.ts";
import { toCsv, toHtml } from "./report.ts";

const USAGE = "Usage: npm run eval -- --dataset <dataset.json> --policy <policy.json> --out <directory>";

/** Exit codes: 0 success, 1 the run did not produce a report, 2 report written with failed cases. */
export async function main(args: readonly string[]): Promise<number> {
  try {
    const { dataset, policy, out } = parse(args);
    const report = await runEvaluation(dataset, policy);
    await writeReport(report, out, [dataset, policy]);
    for (const split of SPLITS) {
      const { queries, errors, retrieval } = report.splits[split];
      console.log(
        `${split}: ${queries} queries, ${retrieval.correct}/${retrieval.total} expected references retrieved, ${errors} failed`,
      );
    }
    console.log(`Report written to ${out}`);
    if (report.errorCount > 0) {
      console.error(`${report.errorCount} case(s) failed; see the report.`);
      return 2;
    }
    return 0;
  } catch (error) {
    if (error instanceof ConfigError) console.error(`Error: ${error.message}`);
    else console.error(error);
    return 1;
  }
}

function parse(args: readonly string[]): { dataset: string; policy: string; out: string } {
  let values;
  try {
    ({ values } = parseArgs({
      args: [...args],
      options: { dataset: { type: "string" }, policy: { type: "string" }, out: { type: "string" } },
    }));
  } catch (error) {
    throw new ConfigError(`${(error as Error).message}\n${USAGE}`);
  }
  const { dataset, policy, out } = values;
  if (!dataset || !policy || !out) throw new ConfigError(`--dataset, --policy and --out are required.\n${USAGE}`);
  return { dataset, policy, out };
}

async function writeReport(report: EvaluationReport, out: string, inputs: readonly string[]): Promise<void> {
  const files = [
    ["report.json", `${JSON.stringify(report, null, 2)}\n`],
    ["regions.csv", toCsv(report)],
    ["report.html", toHtml(report)],
  ] as const;
  const protectedPaths = new Set(inputs.map((path) => resolve(path)));
  if (files.some(([name]) => protectedPaths.has(resolve(out, name)))) {
    throw new ConfigError("The output would overwrite the dataset or policy file.");
  }
  try {
    await mkdir(out, { recursive: true });
    for (const [name, content] of files) await writeFile(join(out, name), content);
  } catch (error) {
    throw new ConfigError(`Cannot write the report: ${(error as Error).message}`);
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
