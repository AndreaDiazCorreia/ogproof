import type { KeyView } from "../../views/key-view.ts";

/** A key problem moves to the top of the rail through its data-mode. */
export function KeyPanel({ view }: { readonly view: KeyView }) {
  return (
    <div id="key-panel" className="panel" data-mode={view.mode}>
      <h2 id="key-title">{view.title}</h2>
      <p id="key-warning" className="hint" role="status" hidden={!view.warning}>
        {view.warning}
      </p>
      <details>
        <summary>Signing key details</summary>
        <p id="key-note" className="hint">
          {view.note}
        </p>
        <p>
          <code id="key-id">{view.fingerprint}</code>
        </p>
      </details>
    </div>
  );
}
