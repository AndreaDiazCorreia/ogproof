import { useEffect, useEffectEvent, useState } from "react";
import type { RefObject } from "react";
import { bindDrop } from "../device/drop-target.ts";

/** Accepts one dropped file on the zone; returns whether a file is dragged over it. */
export function useDropTarget(zone: RefObject<HTMLElement | null>, receive: (file: File) => void): boolean {
  const [dragging, setDragging] = useState(false);
  const onFile = useEffectEvent(receive);
  useEffect(() => {
    if (!zone.current) return;
    return bindDrop(zone.current, window, (file) => onFile(file), setDragging);
  }, [zone]);
  return dragging;
}
