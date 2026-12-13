// Wording for publication, search and timestamp states, without the DOM.
// Publication, manifest integrity and timestamp are always worded separately.
import type { RegistrationReceipt, VerifiedTimestamp } from "#contract";
import type { Publication } from "../flows/register-flow.ts";
import { SEARCH_MAX_HAMMING } from "../config/app-config.ts";
import type { SearchState } from "../flows/verify-flow.ts";
import type { Candidate } from "../index/search.ts";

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
      ? "Server reports: pending. The proof is checked on this device when the record is found by search."
      : reportedTimestamp.status === "confirmed"
        ? "Server reports: confirmed. That is the server's claim, not a verified date; searching the index for this record checks it against Bitcoin on this device."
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

export type RecordTimestampState = "confirmed" | "pending" | "checking" | "unchecked" | "error";

export interface RecordTimestampView {
  readonly state: RecordTimestampState;
  readonly label: string;
  readonly note: string;
}

const TIMESTAMP_MEANING =
  "It shows that this signed manifest existed before that block. It does not show who registered it, when the photo was taken, or that the photo was unedited before registration.";

/** The record detail's timestamp, from a check run on this device or none at all. */
export function describeRecordTimestamp(
  checked: VerifiedTimestamp | "checking",
  { hasTimestampProof, standalone }: { readonly hasTimestampProof: boolean; readonly standalone: boolean },
): RecordTimestampView {
  if (checked === "checking") {
    return { state: "checking", label: "Checking against Bitcoin...", note: "Fetching the block header named by the proof." };
  }
  switch (checked.status) {
    case "confirmed":
      return {
        state: "confirmed",
        label: `Confirmed in Bitcoin block ${checked.blockHeight}, ${formatBlockTime(checked.blockTime)}`,
        note: `Checked on this device: the proof commits to this block's header, which hashes to the block and carries its proof of work. Which block is at that height comes from mempool.space. ${TIMESTAMP_MEANING}`,
      };
    case "pending":
      return {
        state: "pending",
        label: "Pending: this proof has no Bitcoin attestation",
        note: "The proof only points to calendar servers, so it gives no date. Proofs are usually upgraded within a few hours; searching the index again may return a newer one.",
      };
    case "error":
      return { state: "error", label: "Timestamp proof rejected", note: checked.message };
    case "not_checked":
      if (!hasTimestampProof) {
        return {
          state: "unchecked",
          label: "No timestamp proof",
          note: "The index server stamps a registration when it is published. Searching the index for this record returns the proof.",
        };
      }
      return {
        state: "unchecked",
        label: "Not checked",
        note: standalone
          ? "A proof is included, but this standalone file has no network access to fetch Bitcoin block headers."
          : "A proof is included, but no Bitcoin block header could be fetched. Selecting or importing the record again retries.",
      };
  }
}

function formatBlockTime(iso: string): string {
  return `${iso.slice(0, 16).replace("T", " ")} UTC`;
}

export function describeSearch(
  { candidates, rejected, truncated, cutoff }: SearchState,
): { readonly headline: string; readonly notes: readonly string[]; readonly warnings: readonly string[] } {
  const count = candidates.length;
  const notes: string[] = [];
  /** Shown up front: the list is not everything the index may hold. */
  const warnings: string[] = [];
  if (count === 0) {
    notes.push(
      `No reference within ${cutoff} bits of global distance could be used. This does not show that the photo was never registered. An imported bundle can still be compared.`,
    );
  } else if (cutoff > SEARCH_MAX_HAMMING) {
    warnings.push(`Expanded search includes distances up to ${cutoff} bits. Unrelated photos can appear. Check the reference before comparing.`);
    notes.push("Choose a reference to compare, or import a known bundle.");
  } else if (count === 1) {
    notes.push(
      "One returned reference passed the signature and integrity checks on this device, so it is selected. That does not make it the right or original reference: anyone can register a photo.",
    );
  } else {
    notes.push(
      "Anyone can register a photo: passing the local checks does not make a candidate the right one.",
      "Bit agreement compares the global hashes only. It is not a confidence score or the share of the photo left unchanged.",
    );
  }
  if (truncated) {
    warnings.push("The server reports more eligible records than it returned, so some are missing here.");
  }
  if (rejected.length > 0) {
    const reasons = [...new Set(rejected)].join(" ");
    warnings.push(`Records from the server rejected by local checks: ${rejected.length}. ${reasons}`);
  }
  return {
    headline:
      count === 0 ? "No match found" : `${count} candidate ${count === 1 ? "reference" : "references"}`,
    notes,
    warnings,
  };
}

/** One row of the candidate list. position counts from zero in distance order. */
export function describeCandidate({ bundle, globalDistance }: Candidate, position: number) {
  const { registrationId, payload } = bundle.reference.manifest;
  return {
    name: `Reference ${position + 1}`,
    shortId: registrationId.slice(0, 12),
    agreement: `${64 - globalDistance} of 64 global hash bits agree`,
    claimed: payload.claimedAt
      ? `Claimed time (device-declared, not verified): ${payload.claimedAt}`
      : "Claimed time: not declared",
  };
}
