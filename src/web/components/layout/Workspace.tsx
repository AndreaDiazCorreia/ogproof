import type { ReactNode, Ref } from "react";

interface WorkspaceProps {
  /** Above the stage, at a fixed height, so the photo never moves. */
  readonly bar: ReactNode;
  readonly stage: ReactNode;
  readonly railId: string;
  readonly railRef?: Ref<HTMLDivElement>;
  readonly rail: ReactNode;
}

/** A large photo stage with the controls in a rail to its right, or below it on a narrow screen. */
export function Workspace({ bar, stage, railId, railRef, rail }: WorkspaceProps) {
  return (
    <div className="workspace">
      <div className="photo-column">
        <div className="stage-bar">{bar}</div>
        {stage}
      </div>
      <div ref={railRef} id={railId} className="rail">
        {rail}
      </div>
    </div>
  );
}
