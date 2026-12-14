import type { VerifiedBundle } from "../../index/bundle.ts";
import { keyFingerprint } from "../../device/key-store.ts";

interface RecordDetailsProps {
  readonly record: VerifiedBundle;
  readonly timestampNote: string;
  readonly open: boolean;
  readonly onToggle: (open: boolean) => void;
}

/** The reference record. Its integrity and its timestamp are stated apart. */
export function RecordDetails({ record, timestampNote, open, onToggle }: RecordDetailsProps) {
  const { registrationId, payload } = record.reference.manifest;
  return (
    <section id="record" aria-label="Reference record">
      <details id="record-details" open={open} onToggle={(event) => onToggle(event.currentTarget.open)}>
        <summary>Timestamp, key and signature</summary>
        <p id="record-timestamp-note" className="hint">
          {timestampNote}
        </p>
        <dl>
          <dt>Registration ID</dt>
          <dd>
            <code id="record-id">{registrationId}</code>
          </dd>
          <dt>Signature</dt>
          <dd id="record-signature">
            Valid. The ML-DSA-44 signature, Merkle root and registration ID were checked on this device.
          </dd>
          <dt>Signing key fingerprint (SHA-256)</dt>
          <dd>
            <code id="record-key">{keyFingerprint(payload.publicKey)}</code>
          </dd>
          <dt>Device-declared time (signed, not a trusted timestamp)</dt>
          <dd id="record-time">{payload.claimedAt ?? "Not declared"}</dd>
        </dl>
        <p className="hint">
          A valid signature shows the record is unchanged since the holder of this key signed it. The key
          fingerprint identifies a key, not a person, and anyone can sign a record with their own key.
        </p>
      </details>
    </section>
  );
}
