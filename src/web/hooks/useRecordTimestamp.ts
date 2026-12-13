import { useEffect, useState } from "react";
import type { VerifiedTimestamp } from "#contract";
import type { VerifiedBundle } from "../index/bundle.ts";
import { describeRecordTimestamp } from "../views/index-view.ts";
import type { RecordTimestampView } from "../views/index-view.ts";
import { standalone, verifyTimestamp } from "../services.ts";

/** A reference on screen. Each showing gets a new check, so a failed or pending one can be retried. */
export interface ShownRecord {
  readonly bundle: VerifiedBundle;
  readonly showing: number;
}

/** Checks the attached proof against the chain on this device. Only the latest check is shown. */
export function useRecordTimestamp(record: ShownRecord | null): RecordTimestampView | null {
  const [result, setResult] = useState<{ showing: number; timestamp: VerifiedTimestamp } | null>(null);
  useEffect(() => {
    if (!record || !verifyTimestamp) return;
    const { bundle } = record;
    const evidence = bundle.timestampEvidence;
    if (!evidence) return;
    let current = true;
    verifyTimestamp({ evidence, expectedDigest: bundle.reference.manifest.registrationId })
      .catch((error: unknown): VerifiedTimestamp => ({
        status: "error",
        message: error instanceof Error ? error.message : "Timestamp check failed.",
      }))
      .then((checked) => {
        if (current) setResult({ showing: record.showing, timestamp: checked });
      });
    return () => {
      current = false;
    };
  }, [record]);
  if (!record) return null;
  const { bundle } = record;
  const checked = result?.showing === record.showing ? result.timestamp : "checking";
  const timestamp = bundle.timestampEvidence && verifyTimestamp ? checked : bundle.timestamp;
  return describeRecordTimestamp(timestamp, { hasTimestampProof: bundle.hasTimestampProof, standalone });
}
