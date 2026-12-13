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
  const [view, setView] = useState<RecordTimestampView | null>(null);
  useEffect(() => {
    if (!record) return setView(null);
    const { bundle } = record;
    const options = { hasTimestampProof: bundle.hasTimestampProof, standalone };
    const evidence = bundle.timestampEvidence;
    if (!evidence || !verifyTimestamp) return setView(describeRecordTimestamp(bundle.timestamp, options));
    let current = true;
    setView(describeRecordTimestamp("checking", options));
    verifyTimestamp({ evidence, expectedDigest: bundle.reference.manifest.registrationId })
      .catch((error: unknown): VerifiedTimestamp => ({
        status: "error",
        message: error instanceof Error ? error.message : "Timestamp check failed.",
      }))
      .then((checked) => {
        if (current) setView(describeRecordTimestamp(checked, options));
      });
    return () => {
      current = false;
    };
  }, [record]);
  return view;
}
