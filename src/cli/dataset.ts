import type { GridSize, NormalizedBox } from "#contract";
import { ConfigError } from "./errors.ts";

export type Split = "calibration" | "evaluation";
export const SPLITS = ["calibration", "evaluation"] as const;

const MAX_REFERENCES = 1000;
const MAX_QUERIES = 5000;
const MAX_BOXES = 256;

export interface ReferenceEntry {
  readonly id: string;
  readonly path: string;
  readonly sourceId: string;
  readonly split: Split;
}

export type EditAnnotation =
  | { readonly status: "unedited" }
  /** Boxes are null when the photo is known to be edited but not where. */
  | { readonly status: "edited"; readonly boxes: readonly NormalizedBox[] | null }
  | { readonly status: "unknown" };

export interface QueryEntry extends ReferenceEntry {
  /** A reference id, null for an unrelated photo, or undefined when the truth is unknown. */
  readonly expectedReferenceId: string | null | undefined;
  readonly edit: EditAnnotation;
  readonly variant?: string;
}

export interface Dataset {
  readonly gridSize: GridSize;
  readonly description?: string;
  readonly references: readonly ReferenceEntry[];
  readonly queries: readonly QueryEntry[];
}

export function parseDataset(input: unknown): Dataset {
  const root = record(input, "dataset", ["schema", "version", "gridSize", "references", "queries"], ["description"]);
  if (root["schema"] !== "ogproof-eval-dataset" || root["version"] !== 1) {
    throw new ConfigError('Dataset must declare "schema": "ogproof-eval-dataset" and "version": 1.');
  }
  const gridSize = root["gridSize"];
  if (gridSize !== 4 && gridSize !== 8 && gridSize !== 16) {
    throw new ConfigError("Dataset gridSize must be 4, 8 or 16.");
  }

  const references = list(root["references"], "references", MAX_REFERENCES).map((item, i) => {
    const where = `references[${i}]`;
    return entry(record(item, where, ["id", "path", "sourceId", "split"]), where);
  });
  const queries = list(root["queries"], "queries", MAX_QUERIES).map((item, i) => {
    const where = `queries[${i}]`;
    const raw = record(item, where, ["id", "path", "sourceId", "split"], ["expectedReferenceId", "edit", "variant"]);
    const expected = raw["expectedReferenceId"];
    return {
      ...entry(raw, where),
      expectedReferenceId:
        expected === undefined || expected === null ? expected : text(expected, `${where}.expectedReferenceId`),
      edit: editAnnotation(raw["edit"], `${where}.edit`),
      ...(raw["variant"] !== undefined && { variant: text(raw["variant"], `${where}.variant`) }),
    };
  });

  checkUnique(references, "reference");
  checkUnique(queries, "query");
  checkSplits(references, queries);

  return {
    gridSize,
    references,
    queries,
    ...(root["description"] !== undefined && { description: text(root["description"], "description", 2000) }),
  };
}

function checkSplits(references: readonly ReferenceEntry[], queries: readonly QueryEntry[]): void {
  const splits = new Map<string, Split>();
  for (const { sourceId, split } of [...references, ...queries]) {
    if ((splits.get(sourceId) ?? split) !== split) {
      throw new ConfigError(`Split leakage: source "${sourceId}" appears in both calibration and evaluation.`);
    }
    splits.set(sourceId, split);
  }

  const byId = new Map(references.map((reference) => [reference.id, reference]));
  const referenceSources = new Set(references.map((reference) => reference.sourceId));
  for (const query of queries) {
    const expected = query.expectedReferenceId;
    if (typeof expected === "string") {
      const reference = byId.get(expected);
      if (!reference) throw new ConfigError(`Query "${query.id}" expects unknown reference "${expected}".`);
      if (reference.sourceId !== query.sourceId) {
        throw new ConfigError(`Query "${query.id}" and its expected reference must share a sourceId.`);
      }
    } else if (query.edit.status !== "unknown") {
      throw new ConfigError(`Query "${query.id}": an edit annotation requires an expected reference.`);
    } else if (expected === null && referenceSources.has(query.sourceId)) {
      throw new ConfigError(`Query "${query.id}" is marked unrelated but shares a sourceId with a reference.`);
    }
  }
}

function editAnnotation(input: unknown, where: string): EditAnnotation {
  if (input === undefined) return { status: "unknown" };
  const raw = record(input, where, ["status"], ["boxes"]);
  const status = raw["status"];
  if (status === "edited") {
    const boxes = raw["boxes"];
    if (boxes === undefined) return { status, boxes: null };
    return { status, boxes: list(boxes, `${where}.boxes`, MAX_BOXES).map((b, i) => box(b, `${where}.boxes[${i}]`)) };
  }
  if ((status !== "unedited" && status !== "unknown") || raw["boxes"] !== undefined) {
    throw new ConfigError(`${where} must be unedited, edited (with optional boxes) or unknown.`);
  }
  return { status };
}

function box(input: unknown, where: string): NormalizedBox {
  const raw = record(input, where, ["x", "y", "width", "height"]);
  const { x, y, width, height } = raw as unknown as NormalizedBox;
  const inside = (start: number, size: number) =>
    Number.isFinite(start) && Number.isFinite(size) && start >= 0 && size > 0 && start + size <= 1 + 1e-9;
  if (!inside(x, width) || !inside(y, height)) {
    throw new ConfigError(`${where} must be a non-empty box inside the normalized [0, 1] image.`);
  }
  return { x, y, width, height };
}

function entry(raw: Record<string, unknown>, where: string): ReferenceEntry {
  const split = raw["split"];
  if (split !== "calibration" && split !== "evaluation") {
    throw new ConfigError(`${where}.split must be "calibration" or "evaluation".`);
  }
  return {
    id: text(raw["id"], `${where}.id`),
    path: text(raw["path"], `${where}.path`, 1000),
    sourceId: text(raw["sourceId"], `${where}.sourceId`),
    split,
  };
}

/** Rejects unexpected fields so that a misspelled label cannot silently become "unknown". */
function record(
  input: unknown,
  where: string,
  required: readonly string[],
  optional: readonly string[] = [],
): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new ConfigError(`${where} must be an object.`);
  }
  const missing = required.find((key) => !Object.hasOwn(input, key));
  if (missing) throw new ConfigError(`${where} is missing "${missing}".`);
  const extra = Object.keys(input).find((key) => !required.includes(key) && !optional.includes(key));
  if (extra !== undefined) throw new ConfigError(`${where} has unexpected field "${extra}".`);
  return input as Record<string, unknown>;
}

function list(input: unknown, where: string, max: number): unknown[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > max) {
    throw new ConfigError(`${where} must be an array of 1 to ${max} items.`);
  }
  return input;
}

function text(input: unknown, where: string, max = 200): string {
  if (typeof input !== "string" || input.length === 0 || input.length > max) {
    throw new ConfigError(`${where} must be a string of 1 to ${max} characters.`);
  }
  return input;
}

function checkUnique(entries: readonly ReferenceEntry[], kind: string): void {
  const seen = new Set<string>();
  for (const { id } of entries) {
    if (seen.has(id)) throw new ConfigError(`Duplicate ${kind} id "${id}".`);
    seen.add(id);
  }
}
