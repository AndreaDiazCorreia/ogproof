// Ingestion and export of the portable ManifestBundle. Imported files are untrusted.
import type { ManifestBundle, ManifestVerification, Result, TimestampEvidence } from "#contract";
import { parseJsonStrict, verifyManifest } from "#registry";
import { APP_CONTEXT } from "./app-config.ts";

/** A 64-region bundle is about 16 kB; the rest is room for a timestamp proof. */
export const MAX_BUNDLE_BYTES = 256 * 1024;

export interface UnverifiedBundle {
  readonly manifest: unknown;
  readonly timestampEvidence?: unknown;
}

export interface VerifiedBundle extends ManifestVerification {
  /** A proof is attached. It says nothing until a chain verifier checks it. */
  readonly hasTimestampProof: boolean;
  /** A well-formed proof left for the chain check; absent when missing or rejected. */
  readonly timestampEvidence?: TimestampEvidence;
}

/** Keeps a proof that passed the format checks of verifyManifest, for a later chain check. */
export function toVerifiedBundle(verification: ManifestVerification, evidence: unknown): VerifiedBundle {
  const hasTimestampProof = evidence !== undefined;
  const checkable = hasTimestampProof && verification.timestamp.status === "not_checked";
  return {
    ...verification,
    hasTimestampProof,
    ...(checkable ? { timestampEvidence: evidence as TimestampEvidence } : {}),
  };
}

export function serializeBundle(bundle: ManifestBundle): string {
  return `${JSON.stringify(bundle)}\n`;
}

/** Checks the container only. The manifest stays untrusted until verifyManifest succeeds. */
export function parseBundle(text: string): Result<UnverifiedBundle> {
  if (text.length > MAX_BUNDLE_BYTES) return invalid("The bundle file is too large.");
  let data: unknown;
  try {
    data = parseJsonStrict(text);
  } catch (error) {
    return invalid(
      error instanceof Error && error.message.startsWith("Duplicate JSON key")
        ? "The file repeats a JSON key, so it is rejected."
        : "The file is not valid JSON.",
    );
  }
  if (
    typeof data !== "object" ||
    data === null ||
    !Object.hasOwn(data, "manifest") ||
    Object.keys(data).some((key) => key !== "manifest" && key !== "timestampEvidence") ||
    (data as UnverifiedBundle).timestampEvidence === null
  ) {
    return invalid("This is not a signed ogproof bundle.");
  }
  return { ok: true, value: data as UnverifiedBundle };
}

/** Parses, then verifies against the locally approved profile and policy. */
export async function verifyBundle(text: string): Promise<Result<VerifiedBundle>> {
  const parsed = parseBundle(text);
  if (!parsed.ok) return parsed;
  const verified = await verifyManifest({ ...parsed.value, context: APP_CONTEXT });
  if (!verified.ok) return verified;
  return { ok: true, value: toVerifiedBundle(verified.value, parsed.value.timestampEvidence) };
}

function invalid(message: string): Result<never> {
  return { ok: false, error: { code: "invalid_manifest", message } };
}
