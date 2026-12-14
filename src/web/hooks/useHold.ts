import { useEffect } from "react";
import type { RefObject } from "react";
import { bindHold } from "../device/hold-button.ts";

export function useHold(control: RefObject<HTMLElement | null>, hold: () => void, release: () => void): void {
  useEffect(() => {
    if (!control.current) return;
    return bindHold(control.current, window, hold, release);
  }, [control, hold, release]);
}
