import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { QueryState } from "../flows/verify-flow.ts";
import type { ShownRecord } from "./useRecordTimestamp.ts";

export function useReferencePanel(query: QueryState, record: ShownRecord | null, timestampFailed: boolean) {
  const rail = useRef<HTMLDivElement>(null);
  const referenceBox = useRef<HTMLDetailsElement>(null);
  const referenceSummary = useRef<HTMLElement>(null);
  const folded = query.status === "compared" && !timestampFailed;
  const [referenceOpen, setReferenceOpen] = useState(true);
  const [recordOpen, setRecordOpen] = useState(false);

  useLayoutEffect(() => {
    setReferenceOpen(!folded);
    // The view controls are at the top of the rail, wherever it was scrolled to.
    if (query.status === "compared" && rail.current) rail.current.scrollTop = 0;
    // Focus must not be left inside the part that closes.
    if (folded && referenceBox.current?.contains(document.activeElement)) {
      referenceSummary.current?.focus({ preventScroll: true });
    }
  }, [query, folded]);

  useEffect(() => setRecordOpen(timestampFailed), [record, timestampFailed]);

  return { rail, referenceBox, referenceSummary, folded, referenceOpen, setReferenceOpen, recordOpen, setRecordOpen };
}
