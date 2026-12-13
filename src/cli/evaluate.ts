import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import type { ComparisonPolicy, ComparisonResult, ContractError, FingerprintSet, ProcessingProfile } from "#contract";
import { compareVisualOnly, createProfile, fingerprintImage, validatePolicy } from "#engine";
import { parseDataset, SPLITS } from "./dataset.ts";
import type { QueryEntry, ReferenceEntry, Split } from "./dataset.ts";
import { decodeImageBytes, MAX_FILE_BYTES } from "./decode.ts";
import { ConfigError } from "./errors.ts";
import { classifyRegions, summarize } from "./metrics.ts";
import type { RegionTruth, SplitMetrics } from "./metrics.ts";

const MAX_CONFIG_BYTES = 8 * 1024 * 1024;

export interface ImageInfo {
  readonly format: "jpeg" | "png";
  readonly sha256: string;
  /** Stored layout, before EXIF orientation. */
  readonly width: number;
  readonly height: number;
  readonly orientation: number;
  readonly warnings: readonly string[];
}

export interface CaseTiming {
  readonly decodeMs?: number;
  readonly fingerprintMs?: number;
}

export interface ReferenceReport extends ReferenceEntry {
  readonly image?: ImageInfo;
  readonly globalHash?: string;
  readonly timing: CaseTiming;
  readonly error?: ContractError;
}

/**
 * For an expected reference: correct, wrong, missing or ambiguous. For an unrelated
 * photo: rejected, false_match or ambiguous. Without ground truth: unlabeled.
 */
export type RetrievalOutcome =
  | "correct"
  | "wrong"
  | "missing"
  | "ambiguous"
  | "rejected"
  | "false_match"
  | "unlabeled"
  | "error";

export interface Retrieval {
  readonly outcome: RetrievalOutcome;
  /** Nearest eligible reference; on a tie, the first by id. */
  readonly selectedReferenceId: string | null;
  /** Every reference sharing the lowest eligible distance, when more than one. */
  readonly tiedReferenceIds: readonly string[];
  /** All searched references, by distance then id. */
  readonly candidates: readonly { readonly referenceId: string; readonly globalDistance: number }[];
}

export interface QueryReport extends Omit<QueryEntry, "expectedReferenceId"> {
  /** Absent when the dataset does not state the truth. */
  readonly expectedReferenceId?: string | null;
  readonly image?: ImageInfo;
  readonly globalHash?: string;
  readonly retrieval: Retrieval;
  readonly comparison: ComparisonResult | null;
  /** Parallel to the comparison regions. */
  readonly regionTruth: readonly RegionTruth[] | null;
  readonly timing: CaseTiming & { readonly searchMs?: number; readonly compareMs?: number };
  readonly error?: ContractError;
}

export interface EvaluationReport {
  readonly schema: "ogproof-eval-report";
  readonly version: 1;
  readonly generatedAt: string;
  readonly description?: string;
  readonly provenance: {
    readonly profile: ProcessingProfile;
    readonly policy: ComparisonPolicy;
    readonly datasetSha256: string;
    readonly policySha256: string;
    readonly decoder: Readonly<Record<string, string>>;
    readonly runtime: Readonly<Record<string, string>>;
  };
  readonly errorCount: number;
  /** True when a reference failed, so searches did not cover the whole index. */
  readonly incompleteIndex: boolean;
  readonly splits: Readonly<Record<Split, SplitMetrics>>;
  readonly references: readonly ReferenceReport[];
  readonly queries: readonly QueryReport[];
}

interface Processed {
  readonly fingerprints?: FingerprintSet;
  readonly image?: ImageInfo;
  readonly timing: CaseTiming;
  readonly error?: ContractError;
}

export async function runEvaluation(datasetPath: string, policyPath: string): Promise<EvaluationReport> {
  const datasetFile = await readJson(datasetPath, "dataset");
  const policyFile = await readJson(policyPath, "policy");
  const dataset = parseDataset(datasetFile.value);
  const policy = validatePolicy(policyFile.value);
  if (!policy.ok) throw new ConfigError(`Policy: ${policy.error.message}`);
  const profile = createProfile(dataset.gridSize);
  if (!profile.ok) throw new ConfigError(profile.error.message);

  const base = dirname(resolve(datasetPath));
  const splitByContent = new Map<string, Split>();
  const load = async (entry: ReferenceEntry): Promise<Processed> => {
    const processed = await processImage(resolve(base, entry.path), profile.value);
    const sha = processed.image?.sha256;
    if (sha) {
      if ((splitByContent.get(sha) ?? entry.split) !== entry.split) {
        throw new ConfigError(`Split leakage: the file of "${entry.id}" also appears in the other split.`);
      }
      splitByContent.set(sha, entry.split);
    }
    return processed;
  };

  const references: ReferenceReport[] = [];
  const index: { id: string; fingerprints: FingerprintSet }[] = [];
  for (const entry of dataset.references) {
    const { fingerprints, ...processed } = await load(entry);
    if (fingerprints) index.push({ id: entry.id, fingerprints });
    references.push({ ...entry, ...processed, ...(fingerprints && { globalHash: fingerprints.globalHash }) });
  }
  const failedReferences = new Set(references.filter((r) => r.error).map((r) => r.id));

  const queries: QueryReport[] = [];
  for (const entry of dataset.queries) {
    const { fingerprints, timing, error, image } = await load(entry);
    const { expectedReferenceId, ...rest } = entry;
    const common = {
      ...rest,
      ...(expectedReferenceId !== undefined && { expectedReferenceId }),
      ...(image && { image }),
      ...(fingerprints && { globalHash: fingerprints.globalHash }),
    };
    const failed = (failure: ContractError): QueryReport => ({
      ...common,
      retrieval: { outcome: "error", selectedReferenceId: null, tiedReferenceIds: [], candidates: [] },
      comparison: null,
      regionTruth: null,
      timing,
      error: failure,
    });
    if (!fingerprints) {
      queries.push(failed(error!));
      continue;
    }
    if (typeof expectedReferenceId === "string" && failedReferences.has(expectedReferenceId)) {
      queries.push(failed({ code: "invalid_image", message: "The expected reference could not be processed." }));
      continue;
    }

    const searchStart = performance.now();
    const retrieval = search(fingerprints.globalHash, index, policy.value.globalMaxHamming, expectedReferenceId);
    const searchMs = elapsed(searchStart);

    let comparison: ComparisonResult | null = null;
    let compareMs: number | undefined;
    const selected = index.find((reference) => reference.id === retrieval.selectedReferenceId);
    if (selected) {
      const compareStart = performance.now();
      const result = compareVisualOnly({ query: fingerprints, reference: selected.fingerprints, policy: policy.value });
      compareMs = elapsed(compareStart);
      if (!result.ok) {
        queries.push(failed(result.error));
        continue;
      }
      comparison = result.value;
    }

    // Ground truth only applies to the reference the annotation was made against.
    const regionTruth =
      retrieval.outcome === "correct" && comparison?.visual
        ? classifyRegions(entry.edit, comparison.visual.regions)
        : null;
    queries.push({
      ...common,
      retrieval,
      comparison,
      regionTruth,
      timing: { ...timing, searchMs, ...(compareMs !== undefined && { compareMs }) },
    });
  }

  const require = createRequire(import.meta.url);
  const packageVersion = (name: string): string =>
    (require(`../../node_modules/${name}/package.json`) as { version: string }).version;

  return {
    schema: "ogproof-eval-report",
    version: 1,
    generatedAt: new Date().toISOString(),
    ...(dataset.description !== undefined && { description: dataset.description }),
    provenance: {
      profile: profile.value,
      policy: policy.value,
      datasetSha256: datasetFile.sha256,
      policySha256: policyFile.sha256,
      decoder: {
        "jpeg-js": packageVersion("jpeg-js"),
        pngjs: packageVersion("pngjs"),
        exifr: packageVersion("exifr"),
        colorManagement: "none; unsupported color metadata is rejected and untagged files are assumed sRGB",
      },
      runtime: { node: process.version, v8: process.versions.v8, platform: process.platform, arch: process.arch },
    },
    errorCount: [...references, ...queries].filter((item) => item.error).length,
    incompleteIndex: failedReferences.size > 0,
    splits: Object.fromEntries(
      SPLITS.map((split) => [split, summarize(queries.filter((query) => query.split === split))]),
    ) as Record<Split, SplitMetrics>,
    references,
    queries,
  };
}

function search(
  globalHash: string,
  index: readonly { id: string; fingerprints: FingerprintSet }[],
  maxDistance: number,
  expected: string | null | undefined,
): Retrieval {
  const candidates = index
    .map(({ id, fingerprints }) => ({ referenceId: id, globalDistance: hamming(globalHash, fingerprints.globalHash) }))
    .sort(
      (a, b) =>
        a.globalDistance - b.globalDistance || (a.referenceId < b.referenceId ? -1 : a.referenceId > b.referenceId ? 1 : 0),
    );
  const best = candidates[0];
  const eligible = best && best.globalDistance <= maxDistance ? best : undefined;
  const tied = eligible
    ? candidates.filter((c) => c.globalDistance === eligible.globalDistance).map((c) => c.referenceId)
    : [];
  const ambiguous = tied.length > 1;
  const selectedReferenceId = eligible?.referenceId ?? null;

  let outcome: RetrievalOutcome;
  if (expected === undefined) outcome = "unlabeled";
  else if (ambiguous) outcome = "ambiguous";
  else if (expected === null) outcome = eligible ? "false_match" : "rejected";
  else if (!eligible) outcome = "missing";
  else outcome = selectedReferenceId === expected ? "correct" : "wrong";

  return { outcome, selectedReferenceId, tiedReferenceIds: ambiguous ? tied : [], candidates };
}

export function hamming(a: string, b: string): number {
  let bits = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let distance = 0;
  for (; bits > 0n; bits &= bits - 1n) distance++;
  return distance;
}

async function processImage(path: string, profile: ProcessingProfile): Promise<Processed> {
  const failed = (message: string, timing: CaseTiming = {}): Processed => ({
    timing,
    error: { code: "invalid_image", message },
  });
  const decodeStart = performance.now();
  let bytes: Buffer;
  try {
    // Checked before reading so that devices and oversized files are never loaded.
    const info = await stat(path);
    if (!info.isFile()) return failed("Not a regular file.");
    if (info.size > MAX_FILE_BYTES) return failed(`File exceeds ${MAX_FILE_BYTES} bytes.`);
    bytes = await readFile(path);
  } catch (error) {
    // The system message would put an absolute local path in the report.
    return failed(`Could not read the file (${(error as NodeJS.ErrnoException).code ?? "unknown error"}).`);
  }
  const decoded = await decodeImageBytes(bytes);
  const decodeMs = elapsed(decodeStart);
  if (!decoded.ok) return { timing: { decodeMs }, error: decoded.error };

  const { image, format, warnings } = decoded.value;
  const info: ImageInfo = {
    format,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    width: image.width,
    height: image.height,
    orientation: image.orientation,
    warnings,
  };
  const fingerprintStart = performance.now();
  const fingerprints = fingerprintImage({ image, profile });
  const timing = { decodeMs, fingerprintMs: elapsed(fingerprintStart) };
  return fingerprints.ok
    ? { fingerprints: fingerprints.value, image: info, timing }
    : { image: info, timing, error: fingerprints.error };
}

async function readJson(path: string, label: string): Promise<{ value: unknown; sha256: string }> {
  let bytes: Buffer;
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > MAX_CONFIG_BYTES) {
      throw new ConfigError(`The ${label} must be a regular file of at most ${MAX_CONFIG_BYTES} bytes.`);
    }
    bytes = await readFile(path);
  } catch (error) {
    if (error instanceof ConfigError) throw error;
    throw new ConfigError(`Cannot read ${label} "${path}": ${(error as Error).message}`);
  }
  try {
    return { value: JSON.parse(bytes.toString("utf8")), sha256: createHash("sha256").update(bytes).digest("hex") };
  } catch (error) {
    throw new ConfigError(`The ${label} is not valid JSON: ${(error as Error).message}`);
  }
}

const elapsed = (start: number) => Math.round((performance.now() - start) * 1000) / 1000;
