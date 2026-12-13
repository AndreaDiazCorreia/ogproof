import type { StatusTone } from "../../views/stage-view.ts";

interface StatusProps {
  readonly id?: string;
  readonly tone: StatusTone;
  readonly message: string;
}

/** A live status line. It stays in the page while empty, so later messages are announced. */
export function Status({ id, tone, message }: StatusProps) {
  return (
    <p id={id} className="status" role="status" data-state={tone}>
      {message}
    </p>
  );
}
