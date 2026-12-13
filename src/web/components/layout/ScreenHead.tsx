import type { ReactNode, Ref } from "react";
import { HeroArt } from "./HeroArt.tsx";

interface ScreenHeadProps {
  readonly titleRef: Ref<HTMLHeadingElement>;
  readonly titleId: string;
  readonly eyebrow: string;
  /** The verb before "a photo". */
  readonly action: string;
  readonly children: ReactNode;
}

export function ScreenHead({ titleRef, titleId, eyebrow, action, children }: ScreenHeadProps) {
  return (
    <div className="screen-head">
      <HeroArt />
      <p className="eyebrow">{eyebrow}</p>
      <h1 ref={titleRef} id={titleId} tabIndex={-1}>
        {action} a <span>photo</span>
      </h1>
      <p className="purpose">{children}</p>
    </div>
  );
}
