import { DatabaseSync } from "node:sqlite";
import type { Hash64Hex, Manifest, ReportedTimestampState, Sha256Hex } from "#contract";
import { canonicalize } from "#registry";

export interface StoredRecord {
  readonly manifest: Manifest;
  readonly receivedAt: string;
  readonly proof: Uint8Array | null;
  readonly timestamp: ReportedTimestampState;
  /** When the server last tried to stamp this record. */
  readonly lastStampAttempt: string;
}

export interface IndexEntry {
  readonly registrationId: Sha256Hex;
  readonly globalHash: Hash64Hex;
}

interface Row {
  manifest_json: string;
  received_at: string;
  ots_proof: Uint8Array | null;
  timestamp_status: string;
  timestamp_message: string | null;
  last_stamp_attempt: string;
}

function toTimestampState(status: string, message: string | null): ReportedTimestampState {
  switch (status) {
    case "pending":
    case "confirmed":
      return { status };
    case "error":
      return { status, message: message ?? "Unknown timestamp error" };
    default:
      throw new Error(`Corrupt timestamp status in database: ${status}`);
  }
}

export class ManifestStore {
  #db: DatabaseSync;

  constructor(path: string) {
    this.#db = new DatabaseSync(path);
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS manifests (
        registration_id TEXT PRIMARY KEY,
        profile_id TEXT NOT NULL,
        profile_version INTEGER NOT NULL,
        grid_size INTEGER NOT NULL,
        global_hash TEXT NOT NULL,
        manifest_json TEXT NOT NULL,
        received_at TEXT NOT NULL,
        ots_proof BLOB,
        timestamp_status TEXT NOT NULL,
        timestamp_message TEXT,
        last_stamp_attempt TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS manifests_profile ON manifests (profile_id, profile_version, grid_size);
    `);
  }

  get(registrationId: Sha256Hex): StoredRecord | undefined {
    const row = this.#db
      .prepare(
        "SELECT manifest_json, received_at, ots_proof, timestamp_status, timestamp_message, last_stamp_attempt FROM manifests WHERE registration_id = ?",
      )
      .get(registrationId) as Row | undefined;
    if (!row) return undefined;
    return {
      manifest: JSON.parse(row.manifest_json) as Manifest,
      receivedAt: row.received_at,
      proof: row.ots_proof,
      timestamp: toTimestampState(row.timestamp_status, row.timestamp_message),
      lastStampAttempt: row.last_stamp_attempt,
    };
  }

  /** Returns false when the id already exists; the stored record is left untouched. */
  insert(record: StoredRecord): boolean {
    const { manifest, timestamp } = record;
    const result = this.#db
      .prepare(
        `INSERT OR IGNORE INTO manifests
          (registration_id, profile_id, profile_version, grid_size, global_hash, manifest_json,
           received_at, ots_proof, timestamp_status, timestamp_message, last_stamp_attempt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        manifest.registrationId,
        manifest.payload.profile.id,
        manifest.payload.profile.version,
        manifest.payload.profile.grid.size,
        manifest.payload.globalHash,
        canonicalize(manifest),
        record.receivedAt,
        record.proof,
        timestamp.status,
        timestamp.status === "error" ? timestamp.message : null,
        record.lastStampAttempt,
      );
    return result.changes === 1;
  }

  updateTimestamp(registrationId: Sha256Hex, proof: Uint8Array, timestamp: ReportedTimestampState): void {
    this.#db
      .prepare(
        "UPDATE manifests SET ots_proof = ?, timestamp_status = ?, timestamp_message = ? WHERE registration_id = ?",
      )
      .run(proof, timestamp.status, timestamp.status === "error" ? timestamp.message : null, registrationId);
  }

  /** Only replaces a missing proof, so a concurrent successful stamp is never overwritten. */
  saveStampAttempt(
    registrationId: Sha256Hex,
    proof: Uint8Array | null,
    timestamp: ReportedTimestampState,
    attemptedAt: string,
  ): void {
    this.#db
      .prepare(
        `UPDATE manifests SET ots_proof = ?, timestamp_status = ?, timestamp_message = ?, last_stamp_attempt = ?
         WHERE registration_id = ? AND ots_proof IS NULL`,
      )
      .run(proof, timestamp.status, timestamp.status === "error" ? timestamp.message : null, attemptedAt, registrationId);
  }

  unstampedBefore(attemptedBefore: string): Sha256Hex[] {
    const rows = this.#db
      .prepare("SELECT registration_id FROM manifests WHERE ots_proof IS NULL AND last_stamp_attempt <= ?")
      .all(attemptedBefore) as { registration_id: string }[];
    return rows.map((row) => row.registration_id);
  }

  pendingProofs(): { registrationId: Sha256Hex; proof: Uint8Array }[] {
    const rows = this.#db
      .prepare("SELECT registration_id, ots_proof FROM manifests WHERE timestamp_status = 'pending' AND ots_proof IS NOT NULL")
      .all() as { registration_id: string; ots_proof: Uint8Array }[];
    return rows.map((row) => ({ registrationId: row.registration_id, proof: row.ots_proof }));
  }

  entries(profileId: string, profileVersion: number, gridSize: number): IndexEntry[] {
    const rows = this.#db
      .prepare(
        "SELECT registration_id, global_hash FROM manifests WHERE profile_id = ? AND profile_version = ? AND grid_size = ?",
      )
      .all(profileId, profileVersion, gridSize) as { registration_id: string; global_hash: string }[];
    return rows.map((row) => ({ registrationId: row.registration_id, globalHash: row.global_hash }));
  }

  close(): void {
    this.#db.close();
  }
}
