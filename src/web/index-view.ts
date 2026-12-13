// Wording for publication, search and timestamp states, without the DOM.
// Publication, manifest integrity and timestamp are always worded separately.
import type { RegistrationReceipt } from "#contract";
import type { VerifiedBundle } from "./bundle.ts";
import type { Publication } from "./register-flow.ts";
import type { CheckedCandidates } from "./search.ts";

export const OFFLINE_NOTE =
  "Run the web app with the index server to publish/search. This standalone file has no network access.";

export interface PublicationView {
  readonly title: string;
  readonly tone: "idle" | "working" | "done" | "error";
  readonly message: string;
  readonly button: string;
  readonly disabled: boolean;
  /** Present only after a valid acknowledgment from the server. */
  readonly receipt: readonly (readonly [label: string, value: string])[] | null;
}

export function describePublication(
  { publishing, receipt, error }: Publication,
  available: boolean,
): PublicationView {
  const view = {
    title: receipt ? "Registered in the index" : "Created locally, not published",
    button: publishing ? "Publishing..." : receipt ? "Publish the same manifest again" : "Publish to index",
    disabled: publishing || !available,
    receipt: receipt ? receiptRows(receipt) : null,
  };
  if (!available) return { ...view, tone: "idle", message: OFFLINE_NOTE };
  if (publishing) return { ...view, tone: "working", message: "Sending the signed manifest to the index..." };
  if (error) {
    return {
      ...view,
      tone: "error",
      message: receipt
        ? `The latest attempt failed: ${error.message} The earlier acknowledgment still stands.`
        : `Publication not confirmed: ${error.message} The server may or may not have stored the manifest. Publishing again is safe and sends the same signed manifest.`,
    };
  }
  if (!receipt) return { ...view, tone: "idle", message: "" };
  return { ...view, tone: "done", message: "The index server acknowledged the registration." };
}

function receiptRows({ disposition, receivedAt, reportedTimestamp }: RegistrationReceipt) {
  const timestamp =
    reportedTimestamp.status === "pending"
      ? "Server reports: pending. Not checked by this page."
      : reportedTimestamp.status === "confirmed"
        ? "Server reports: confirmed. This page has no Bitcoin chain verifier, so it is not a verified date."
        : `Server reports an error: ${reportedTimestamp.message}. The registration stands without a timestamp. Publishing again after a minute asks for the current state.`;
  return [
    [
      "Index record",
      disposition === "created" ? "Created by this request" : "Already in the index",
    ],
    ["Received by the server (its own clock, not a trusted timestamp)", receivedAt],
    ["Timestamp (server-reported)", timestamp],
  ] as const;
}

/** The local state of a verified bundle's timestamp. Nothing here confirms a date. */
export function describeTimestamp({ timestamp, hasTimestampProof }: VerifiedBundle): string {
  if (timestamp.status === "error") return `Error: ${timestamp.message}`;
  return hasTimestampProof
    ? "Not checked. A proof is included, but this page has no Bitcoin chain verifier."
    : "Not checked. The bundle includes no timestamp proof.";
}

export function describeSearch(
  { candidates, rejected, truncated }: CheckedCandidates & { readonly truncated: boolean },
  cutoff: number,
): { readonly headline: string; readonly notes: readonly string[] } {
  const count = candidates.length;
  const notes: string[] = [];
  if (count === 0) {
    notes.push(
      `No reference within ${cutoff} bits of global distance could be used. This does not show that the photo was never registered. An imported bundle can still be compared.`,
    );
  } else {
    notes.push(
      "Each candidate passed the signature and integrity checks on this device. That does not make it the right reference: anyone can register a photo. Choose one to compare.",
    );
  }
  if (truncated) {
    notes.push("The server reports more eligible records than it returned, so some are missing here.");
  }
  if (rejected.length > 0) {
    const reasons = [...new Set(rejected)].join(" ");
    notes.push(`Records from the server rejected by local checks: ${rejected.length}. ${reasons}`);
  }
  return {
    headline:
      count === 0 ? "No match found" : `${count} candidate ${count === 1 ? "reference" : "references"}`,
    notes,
  };
}
