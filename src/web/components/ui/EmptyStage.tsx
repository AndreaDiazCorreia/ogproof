import { useRef } from "react";
import type { RefObject } from "react";
import { useFocusHandoff } from "../../hooks/useFocus.ts";

export interface StageAction {
  readonly label: string;
  readonly onClick: () => void;
}

interface EmptyStageProps {
  readonly title: string;
  readonly message: string;
  readonly action: StageAction | null;
  readonly formats: string;
  /** Receives focus when the part that holds it disappears. */
  readonly focusFallback: RefObject<HTMLElement | null>;
}

export function EmptyStage({ title, message, action, formats, focusFallback }: EmptyStageProps) {
  const container = useRef<HTMLDivElement>(null);
  useFocusHandoff(container, focusFallback);
  return (
    <div ref={container} className="empty">
      <span className="upload-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24">
          <path d="M12 16V4m-5 5 5-5 5 5M4 17v3h16v-3" />
        </svg>
      </span>
      <p className="empty-title">{title}</p>
      {message && <p className="hint">{message}</p>}
      {action && <ActionButton action={action} focusFallback={focusFallback} />}
      {formats && <p className="hint">{formats}</p>}
    </div>
  );
}

function ActionButton({ action, focusFallback }: { action: StageAction; focusFallback: RefObject<HTMLElement | null> }) {
  const button = useRef<HTMLButtonElement>(null);
  useFocusHandoff(button, focusFallback);
  return (
    <button ref={button} className="primary" type="button" onClick={action.onClick}>
      {action.label}
    </button>
  );
}
