import { useEffect, useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";

/**
 * Moves focus to the fallback when the element is removed while focused, so it
 * is not lost to the page. Layout cleanups run before React removes the node.
 */
export function useFocusHandoff(
  element: RefObject<HTMLElement | null>,
  fallback: RefObject<HTMLElement | null>,
): void {
  useLayoutEffect(() => {
    const node = element.current;
    return () => {
      if (node?.contains(document.activeElement)) fallback.current?.focus({ preventScroll: true });
    };
  }, [element, fallback]);
}

/** Focuses the target each time the screen becomes active, but not on first load. */
export function useFocusOnActivate(active: boolean, target: RefObject<HTMLElement | null>): void {
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) target.current?.focus();
    wasActive.current = active;
  }, [active, target]);
}
