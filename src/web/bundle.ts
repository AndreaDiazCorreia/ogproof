// Ingestion and export of the portable ManifestBundle. Imported files are untrusted.
import type { ManifestBundle, ManifestVerification, Result } from "#contract";
import { verifyManifest } from "#registry";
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
}

export function serializeBundle(bundle: ManifestBundle): string {
  return `${JSON.stringify(bundle)}\n`;
}

/** Checks the container only. The manifest stays untrusted until verifyManifest succeeds. */
export function parseBundle(text: string): Result<UnverifiedBundle> {
  if (text.length > MAX_BUNDLE_BYTES) return invalid("The bundle file is too large.");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return invalid("The file is not valid JSON.");
  }
  if (hasDuplicateKey(text)) return invalid("The file repeats a JSON key, so it is rejected.");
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
  return {
    ok: true,
    value: { ...verified.value, hasTimestampProof: parsed.value.timestampEvidence !== undefined },
  };
}

/** JSON.parse keeps only the last duplicate, so keys are checked on the text. Needs valid JSON. */
function hasDuplicateKey(json: string): boolean {
  const objects: Set<string>[] = [];
  // Strings are matched whole, so braces inside them are ignored. A colon marks a key.
  for (const [token, text, colon] of json.matchAll(/("[^"\\]*(?:\\.[^"\\]*)*")(\s*:)?|[{}]/g)) {
    if (token === "{") objects.push(new Set());
    else if (token === "}") objects.pop();
    else if (colon !== undefined) {
      const key = JSON.parse(text!) as string;
      const keys = objects.at(-1)!;
      if (keys.has(key)) return true;
      keys.add(key);
    }
  }
  return false;
}

function invalid(message: string): Result<never> {
  return { ok: false, error: { code: "invalid_manifest", message } };
}
