import type { RegionResult } from "#contract";
import type { EditAnnotation } from "./dataset.ts";
import type { QueryReport } from "./evaluate.ts";

export type RegionTruth = "edited" | "unedited" | "unknown";

/** A region is edited when an annotated box overlaps it with positive area. */
export function classifyRegions(edit: EditAnnotation, regions: readonly RegionResult[]): RegionTruth[] {
  return regions.map(({ box: region }) => {
    if (edit.status === "unedited") return "unedited";
    if (edit.status !== "edited" || edit.boxes === null) return "unknown";
    // The tolerance keeps boxes drawn on a grid line out of the neighboring region.
    const overlaps = edit.boxes.some(
      (box) =>
        Math.min(box.x + box.width, region.x + region.width) - Math.max(box.x, region.x) > 1e-9 &&
        Math.min(box.y + box.height, region.y + region.height) - Math.max(box.y, region.y) > 1e-9,
    );
    return overlaps ? "edited" : "unedited";
  });
}

export interface SplitMetrics {
  readonly queries: number;
  readonly errors: number;
  /** Queries with an expected reference; the outcomes add up to total. */
  readonly retrieval: {
    total: number;
    correct: number;
    wrong: number;
    missing: number;
    ambiguous: number;
    error: number;
  };
  readonly unrelated: {
    total: number;
    rejected: number;
    false_match: number;
    ambiguous: number;
    error: number;
  };
  /** Queries with unknown retrieval truth, excluded from every rate. */
  readonly unlabeled: number;
  /** Unedited queries with an expected reference. */
  readonly falseAlerts: {
    total: number;
    retrievalFailures: number;
    /** Correctly retrieved: the denominator of the three outcomes below. */
    evaluated: number;
    withAlert: number;
    inconclusiveOnly: number;
    clean: number;
  };
  /** Edited queries with annotated boxes; region counts cover correct retrievals only. */
  readonly localization: {
    total: number;
    retrievalFailures: number;
    evaluated: number;
    imagesWithHit: number;
    editedRegions: number;
    hit: number;
    missed: number;
    editedInconclusive: number;
    healthyRegions: number;
    falseFlag: number;
    healthyClear: number;
    healthyInconclusive: number;
  };
  /** Queries with an expected reference but no usable edit annotation. */
  readonly annotations: { unknownEditStatus: number; editedWithoutBoxes: number };
}

export function summarize(queries: readonly QueryReport[]): SplitMetrics {
  const metrics: SplitMetrics = {
    queries: queries.length,
    errors: queries.filter((query) => query.error).length,
    retrieval: { total: 0, correct: 0, wrong: 0, missing: 0, ambiguous: 0, error: 0 },
    unrelated: { total: 0, rejected: 0, false_match: 0, ambiguous: 0, error: 0 },
    unlabeled: queries.filter((query) => query.expectedReferenceId === undefined).length,
    falseAlerts: { total: 0, retrievalFailures: 0, evaluated: 0, withAlert: 0, inconclusiveOnly: 0, clean: 0 },
    localization: {
      total: 0,
      retrievalFailures: 0,
      evaluated: 0,
      imagesWithHit: 0,
      editedRegions: 0,
      hit: 0,
      missed: 0,
      editedInconclusive: 0,
      healthyRegions: 0,
      falseFlag: 0,
      healthyClear: 0,
      healthyInconclusive: 0,
    },
    annotations: { unknownEditStatus: 0, editedWithoutBoxes: 0 },
  };
  const { retrieval, unrelated, falseAlerts, localization, annotations } = metrics;

  for (const query of queries) {
    const { outcome } = query.retrieval;
    if (query.expectedReferenceId === null) {
      unrelated.total++;
      unrelated[outcome as "rejected" | "false_match" | "ambiguous" | "error"]++;
    }
    if (typeof query.expectedReferenceId !== "string") continue;
    retrieval.total++;
    retrieval[outcome as "correct" | "wrong" | "missing" | "ambiguous" | "error"]++;

    const visual = outcome === "correct" ? query.comparison?.visual : null;
    const { edit } = query;
    if (edit.status === "unknown") {
      annotations.unknownEditStatus++;
    } else if (edit.status === "unedited") {
      falseAlerts.total++;
      if (!visual) falseAlerts.retrievalFailures++;
      else {
        falseAlerts.evaluated++;
        if (visual.status === "differences_detected") falseAlerts.withAlert++;
        else if (visual.status === "inconclusive") falseAlerts.inconclusiveOnly++;
        else falseAlerts.clean++;
      }
    } else if (edit.boxes === null) {
      annotations.editedWithoutBoxes++;
    } else {
      localization.total++;
      if (!visual) {
        localization.retrievalFailures++;
        continue;
      }
      localization.evaluated++;
      let localized = false;
      visual.regions.forEach(({ status }, i) => {
        if (query.regionTruth![i] === "edited") {
          localization.editedRegions++;
          if (status === "difference_detected") {
            localization.hit++;
            localized = true;
          } else if (status === "inconclusive") localization.editedInconclusive++;
          else localization.missed++;
        } else {
          localization.healthyRegions++;
          if (status === "difference_detected") localization.falseFlag++;
          else if (status === "inconclusive") localization.healthyInconclusive++;
          else localization.healthyClear++;
        }
      });
      if (localized) localization.imagesWithHit++;
    }
  }
  return metrics;
}

/** Label of one region for the CSV and HTML reports; empty without ground truth. */
export function regionOutcome(truth: RegionTruth, status: RegionResult["status"]): string {
  if (truth === "unknown") return "";
  if (status === "inconclusive") return truth === "edited" ? "edited_inconclusive" : "healthy_inconclusive";
  if (status === "difference_detected") return truth === "edited" ? "hit" : "false_flag";
  return truth === "edited" ? "missed" : "healthy_clear";
}
