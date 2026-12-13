// Renders the CSV and the static HTML. Every dataset string is untrusted.
import { SPLITS } from "./dataset.ts";
import type { EvaluationReport, QueryReport } from "./evaluate.ts";
import { regionOutcome } from "./metrics.ts";
import type { SplitMetrics } from "./metrics.ts";

const CSV_COLUMNS = [
  "split",
  "query_id",
  "source_id",
  "variant",
  "expected_reference_id",
  "selected_reference_id",
  "retrieval_outcome",
  "edit_status",
  "global_distance",
  "visual_status",
  "region_index",
  "x",
  "y",
  "width",
  "height",
  "structure_distance",
  "mean_color_distance",
  "std_color_distance",
  "region_status",
  "region_truth",
  "region_outcome",
  "error_code",
  "error_message",
];

/** One row per compared region; a query without regions keeps a single row. */
export function toCsv(report: EvaluationReport): string {
  const rows: string[] = [CSV_COLUMNS.join(",")];
  for (const query of report.queries) {
    const head = [
      query.split,
      query.id,
      query.sourceId,
      query.variant,
      expectedLabel(query),
      query.retrieval.selectedReferenceId,
      query.retrieval.outcome,
      query.edit.status,
      query.comparison?.globalDistance,
      query.comparison?.visual?.status ?? query.comparison?.eligibility,
    ];
    const tail = [query.error?.code, query.error?.message];
    const regions = query.comparison?.visual?.regions;
    if (!regions) {
      rows.push(csvRow([...head, ...Array<undefined>(11).fill(undefined), ...tail]));
      continue;
    }
    regions.forEach((region, i) => {
      const truth = query.regionTruth?.[i];
      rows.push(
        csvRow([
          ...head,
          region.index,
          region.box.x,
          region.box.y,
          region.box.width,
          region.box.height,
          region.structureDistance,
          region.meanColorDistance,
          region.stdColorDistance,
          region.status,
          truth,
          truth && regionOutcome(truth, region.status),
          ...tail,
        ]),
      );
    });
  }
  return `${rows.join("\r\n")}\r\n`;
}

export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return String(value);
  // A leading quote stops spreadsheets from evaluating the cell as a formula.
  const safe = /^[\s]*[=+\-@＝＋－＠]|^[\t\r\n]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

const csvRow = (cells: readonly (string | number | null | undefined)[]) => cells.map(csvCell).join(",");

function expectedLabel(query: QueryReport): string {
  if (query.expectedReferenceId === undefined) return "(unknown)";
  return query.expectedReferenceId ?? "(unrelated)";
}

export function escapeHtml(value: unknown): string {
  return String(value).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

const STYLE = `
body{font:14px/1.5 system-ui,sans-serif;margin:2rem auto;max-width:72rem;padding:0 1rem;color:#1a1a1a}
h1{margin-bottom:0}h2{margin-top:2.5rem;border-bottom:1px solid #ccc}
table{border-collapse:collapse;margin:.5rem 0}
th,td{border:1px solid #ccc;padding:.25rem .55rem;text-align:left;vertical-align:top;overflow-wrap:anywhere}
th{background:#f2f2f2}
.scroll{overflow-x:auto}
.note{background:#fff5d6;border:1px solid #e0c46c;padding:.6rem 1rem}
.bad{background:#fde2e1}.warn{background:#fff5d6}
.query{border:1px solid #ddd;border-radius:6px;padding:0 1rem 1rem;margin:1rem 0}
.map{display:grid;gap:1px;width:16rem;aspect-ratio:1;margin:.5rem 0}
.map span{border:1px solid #bbb;background:#fff}
.map .difference_detected{background:#d9534f;border-color:#d9534f}
.map .inconclusive{background:#bbb}
.map .edited{outline:2px solid #1a1a1a;outline-offset:-3px}
pre{background:#f6f6f6;padding:1rem;overflow-x:auto}
summary{cursor:pointer}
`;

export function toHtml(report: EvaluationReport): string {
  const referenceErrors = report.references.filter((reference) => reference.error);
  const warnings = [...report.references, ...report.queries].flatMap((item) =>
    (item.image?.warnings ?? []).map((warning) => [item.id, warning]),
  );
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ogproof offline evaluation</title>
<style>${STYLE}</style>
</head>
<body>
<h1>ogproof offline evaluation</h1>
<p>Generated ${escapeHtml(report.generatedAt)}. ${report.references.length} references, ${report.queries.length} queries, grid ${report.provenance.profile.grid.size} x ${report.provenance.profile.grid.size}.</p>
${report.description === undefined ? "" : `<p><strong>Dataset:</strong> ${escapeHtml(report.description)}</p>`}
<p class="note">Diagnostic results for this dataset and policy only, not a general accuracy estimate. No cryptographic check, registration or timestamp was performed.</p>
<p class="note">Color: no conversion is performed. Images with an ICC profile (including many phone photos and sRGB-tagged exports), PNG color metadata without an sRGB declaration, or an EXIF Adobe RGB declaration are rejected and appear as failed cases. Untagged files are assumed to be sRGB. Results are not guaranteed to match a browser.</p>
${report.errorCount === 0 ? "" : `<p class="note bad">${report.errorCount} case(s) failed. ${report.incompleteIndex ? "At least one reference failed, so searches did not cover the whole index." : ""}</p>`}
<h2>Summary by split</h2>
${summaryTable(report)}
${referenceErrors.length === 0 ? "" : `<h2>Failed references</h2>${table(["Reference", "Split", "Error"], referenceErrors.map((r) => [r.id, r.split, `${r.error!.code}: ${r.error!.message}`]))}`}
${warnings.length === 0 ? "" : `<h2>Decoder warnings</h2>${table(["Case", "Warning"], warnings)}`}
<h2>Queries</h2>
${table(
  ["Query", "Split", "Expected", "Selected", "Retrieval", "Edit label", "Global distance", "Visual result", "Error"],
  report.queries.map((q) => [
    q.id,
    q.split,
    expectedLabel(q),
    q.retrieval.selectedReferenceId ?? "-",
    q.retrieval.outcome,
    q.edit.status,
    q.comparison?.globalDistance ?? "-",
    q.comparison?.visual?.status ?? "-",
    q.error ? `${q.error.code}: ${q.error.message}` : "",
  ]),
)}
<h2>Per-query detail</h2>
<p>Map: red = difference detected, gray = inconclusive, white = no difference detected, dark outline = annotated edit.</p>
${report.queries.map(queryDetail).join("\n")}
<h2>References</h2>
${table(
  ["Reference", "Source", "Split", "Path", "Global hash", "Decode ms", "Fingerprint ms"],
  report.references.map((r) => [
    r.id,
    r.sourceId,
    r.split,
    r.path,
    r.globalHash ?? "-",
    r.timing.decodeMs ?? "-",
    r.timing.fingerprintMs ?? "-",
  ]),
)}
<h2>Provenance</h2>
<pre>${escapeHtml(JSON.stringify(report.provenance, null, 2))}</pre>
</body>
</html>
`;
}

function summaryTable(report: EvaluationReport): string {
  const of = (count: number, total: number) => (total === 0 ? "n/a (0 cases)" : `${count} / ${total}`);
  const rows: [string, (m: SplitMetrics) => string | number][] = [
    ["Queries", (m) => m.queries],
    ["Failed queries", (m) => m.errors],
    ["Retrieval: correct", (m) => of(m.retrieval.correct, m.retrieval.total)],
    ["Retrieval: wrong reference", (m) => of(m.retrieval.wrong, m.retrieval.total)],
    ["Retrieval: missing", (m) => of(m.retrieval.missing, m.retrieval.total)],
    ["Retrieval: ambiguous (hash tie)", (m) => of(m.retrieval.ambiguous, m.retrieval.total)],
    ["Retrieval: processing error", (m) => of(m.retrieval.error, m.retrieval.total)],
    ["Unrelated: no eligible reference", (m) => of(m.unrelated.rejected, m.unrelated.total)],
    ["Unrelated: false match", (m) => of(m.unrelated.false_match, m.unrelated.total)],
    ["Unrelated: ambiguous", (m) => of(m.unrelated.ambiguous, m.unrelated.total)],
    ["Unrelated: processing error", (m) => of(m.unrelated.error, m.unrelated.total)],
    ["Unknown retrieval truth (excluded)", (m) => m.unlabeled],
    ["Unedited: retrieval failed end to end", (m) => of(m.falseAlerts.retrievalFailures, m.falseAlerts.total)],
    ["Unedited, retrieved: images with a false alert", (m) => of(m.falseAlerts.withAlert, m.falseAlerts.evaluated)],
    ["Unedited, retrieved: inconclusive, no alert", (m) => of(m.falseAlerts.inconclusiveOnly, m.falseAlerts.evaluated)],
    ["Unedited, retrieved: no differences", (m) => of(m.falseAlerts.clean, m.falseAlerts.evaluated)],
    ["Edited: retrieval failed end to end", (m) => of(m.localization.retrievalFailures, m.localization.total)],
    ["Edited, retrieved: images with at least one hit", (m) => of(m.localization.imagesWithHit, m.localization.evaluated)],
    ["Edited regions: hit", (m) => of(m.localization.hit, m.localization.editedRegions)],
    ["Edited regions: missed", (m) => of(m.localization.missed, m.localization.editedRegions)],
    ["Edited regions: inconclusive", (m) => of(m.localization.editedInconclusive, m.localization.editedRegions)],
    ["Healthy regions of edited images: false flag", (m) => of(m.localization.falseFlag, m.localization.healthyRegions)],
    ["Healthy regions of edited images: inconclusive", (m) => of(m.localization.healthyInconclusive, m.localization.healthyRegions)],
    ["Unknown edit status (excluded)", (m) => m.annotations.unknownEditStatus],
    ["Edited without boxes (excluded)", (m) => m.annotations.editedWithoutBoxes],
  ];
  return table(
    ["Metric", ...SPLITS],
    rows.map(([label, value]) => [label, ...SPLITS.map((split) => value(report.splits[split]))]),
  );
}

function queryDetail(query: QueryReport): string {
  const { retrieval, timing, error } = query;
  const visual = query.comparison?.visual;
  const failed = error || ["wrong", "missing", "ambiguous", "false_match"].includes(retrieval.outcome);
  const facts: [string, unknown][] = [
    ["Path", query.path],
    ["Source", query.sourceId],
    ["Variant", query.variant ?? "-"],
    ["Retrieval", retrieval.outcome],
    [
      "Nearest references (distance)",
      retrieval.candidates.slice(0, 5).map((c) => `${c.referenceId} (${c.globalDistance})`).join(", ") || "-",
    ],
    ["Tied references", retrieval.tiedReferenceIds.join(", ") || "-"],
    ["Eligibility", query.comparison?.eligibility ?? (error ? "-" : "no eligible reference")],
    ["Visual result", visual?.status ?? "-"],
    [
      "Timing (ms)",
      `decode ${timing.decodeMs ?? "-"}, fingerprint ${timing.fingerprintMs ?? "-"}, search ${timing.searchMs ?? "-"}, compare ${timing.compareMs ?? "-"}`,
    ],
    ...(error ? [["Error", `${error.code}: ${error.message}`] as [string, unknown]] : []),
  ];

  let regions = "";
  if (visual) {
    const grid = Math.round(Math.sqrt(visual.regions.length));
    const cells = visual.regions
      .map((r, i) => {
        const truth = query.regionTruth?.[i] === "edited" ? " edited" : "";
        return `<span class="${r.status}${truth}" title="Region ${r.index}: ${r.status}"></span>`;
      })
      .join("");
    const ambiguity =
      retrieval.outcome === "correct"
        ? ""
        : `<p class="note">Compared against the selected reference although retrieval is "${escapeHtml(retrieval.outcome)}"; excluded from visual rates.</p>`;
    regions = `${ambiguity}<div class="map" style="grid-template-columns:repeat(${grid},1fr)">${cells}</div>
<details><summary>${visual.regions.length} regions</summary>
${table(
  ["Region", "Structure distance", "Mean color distance", "Std color distance", "Status", "Truth", "Outcome"],
  visual.regions.map((r, i) => {
    const truth = query.regionTruth?.[i];
    return [
      r.index,
      r.structureDistance,
      r.meanColorDistance,
      r.stdColorDistance,
      r.status,
      truth ?? "-",
      (truth && regionOutcome(truth, r.status)) || "-",
    ];
  }),
)}
</details>`;
  }
  return `<section class="query${failed ? " warn" : ""}">
<h3>${escapeHtml(query.id)} (${query.split})</h3>
${table(["Field", "Value"], facts)}
${regions}
</section>`;
}

/** Escapes every header and cell. */
function table(headers: readonly unknown[], rows: readonly (readonly unknown[])[]): string {
  const row = (cells: readonly unknown[], tag: "th" | "td") =>
    `<tr>${cells.map((cell) => `<${tag}>${escapeHtml(cell)}</${tag}>`).join("")}</tr>`;
  return `<div class="scroll"><table>${row(headers, "th")}${rows.map((cells) => row(cells, "td")).join("")}</table></div>`;
}
