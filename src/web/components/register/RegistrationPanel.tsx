import { describePublication } from "../../views/index-view.ts";
import type { Publication, Registration } from "../../flows/register-flow.ts";
import { Status } from "../ui/Status.tsx";
import { Terms } from "../ui/Terms.tsx";

interface RegistrationPanelProps {
  readonly registration: Registration;
  readonly publication: Publication;
  /** False in a build without a server: saving the bundle is then the main thing left to do. */
  readonly canPublish: boolean;
  readonly onPublish: () => void;
  readonly onDownload: () => void;
}

export function RegistrationPanel({ registration, publication, canPublish, onPublish, onDownload }: RegistrationPanelProps) {
  const { manifest, key, fileName } = registration;
  const view = describePublication(publication, canPublish);
  // Once acknowledged, sending again is a rare action and no longer the main one.
  const publishIsMain = canPublish && !view.receipt;
  return (
    <div id="registration" className="panel">
      <h2 id="registration-title">{view.title}</h2>
      <p className="hint">Manifest integrity verified on this device.</p>
      <div className="actions stacked">
        <button
          id="publish"
          className={publishIsMain ? "primary" : undefined}
          type="button"
          disabled={view.disabled}
          onClick={onPublish}
        >
          {view.button}
        </button>
        <button id="download" className={canPublish ? undefined : "primary"} type="button" onClick={onDownload}>
          Download bundle
        </button>
      </div>
      <Status id="publish-status" tone={view.tone} message={view.message} />
      {view.receipt && <Terms id="receipt" rows={view.receipt} />}
      <p className="hint">
        Publishing sends the signed manifest, never the photo. Others can find it, and fingerprints can reveal
        information about the photo.
      </p>
      <details>
        <summary>Registration details</summary>
        <dl>
          <dt>Registration ID</dt>
          <dd>
            <code id="registration-id">{manifest.registrationId}</code>
          </dd>
          <dt>Public key fingerprint (SHA-256)</dt>
          <dd>
            <code id="registration-key">
              {key.fingerprint}
              {key.mode === "session" ? " (session-only key)" : ""}
            </code>
          </dd>
          <dt>Device-declared time (signed, not a trusted timestamp)</dt>
          <dd id="registration-time">{manifest.payload.claimedAt ?? "Not declared"}</dd>
          <dt>Photo file (not included in the bundle)</dt>
          <dd id="registration-file">{fileName}</dd>
        </dl>
        <p className="hint">
          The manifest holds fingerprints of 64 regions, the signature, the public key and the declared time. The
          file name and private key are never sent. After publishing, the server asks OpenTimestamps calendars to
          stamp the registration ID.
        </p>
        <p className="hint">
          The bundle can be downloaded until another photo is chosen. A registration that is published but not yet
          acknowledged is kept in this browser only to be sent again.
        </p>
      </details>
    </div>
  );
}
