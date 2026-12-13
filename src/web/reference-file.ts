// A reference file is a raw FingerprintSet. It is unsigned: anyone can write or edit one.
import type { FingerprintSet, Result } from "#contract";
import { validateFingerprintSet } from "#engine";

export function serializeReference(fingerprints: FingerprintSet): string {
  return `${JSON.stringify(fingerprints, null, 2)}\n`;
}

export function parseReference(text: string): Result<FingerprintSet> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: { code: "invalid_fingerprint", message: "The file is not valid JSON." } };
  }
  return validateFingerprintSet(data);
}
