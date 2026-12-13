import type { CSSProperties } from "react";

/** Custom properties for an inline style, which React's style type does not list. */
export function cssVars(values: Readonly<Record<`--${string}`, string>>): CSSProperties {
  return values as CSSProperties;
}
