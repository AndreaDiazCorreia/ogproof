// What a proof attests, and the check of a Bitcoin attestation against a
// block header source.
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import type { ReportedTimestampState, TimestampVerificationInput, VerifiedTimestamp } from "#contract";
import { decodeBase64Url } from "../encoding.ts";
import { bytesEqual, DIGEST_LENGTH, OtsError, parseOtsProof } from "./format.ts";
import type { OtsTimestamp } from "./format.ts";

export interface BitcoinAttestationInfo {
  readonly height: number;
  /** Block merkle root in the byte order block explorers display. */
  readonly merkleRoot: string;
}

export type OtsStatus =
  | { readonly status: "pending"; readonly calendars: readonly string[] }
  | { readonly status: "confirmed"; readonly bitcoin: readonly BitcoinAttestationInfo[] }
  | { readonly status: "error"; readonly message: string };

export interface BlockHeader {
  readonly hash: string;
  /** Display byte order, as returned by block explorers. */
  readonly merkleRoot: string;
  /** Unix seconds. */
  readonly time: number;
}

export type BlockHeaderLookup = (height: number) => Promise<BlockHeader>;

function collectStatus(
  node: OtsTimestamp,
  pending: Set<string>,
  bitcoin: BitcoinAttestationInfo[],
): void {
  for (const attestation of node.attestations) {
    if (attestation.kind === "pending") pending.add(attestation.uri);
    if (attestation.kind === "bitcoin") {
      if (node.msg.length !== DIGEST_LENGTH) throw new OtsError("Bitcoin attestation on a non-32-byte message");
      bitcoin.push({ height: attestation.height, merkleRoot: bytesToHex(node.msg.slice().reverse()) });
    }
  }
  for (const { child } of node.branches) collectStatus(child, pending, bitcoin);
}

/** Reads the attestations in a proof. Confirmed here means claimed, not checked against the chain. */
export function inspectOtsProof(bytes: Uint8Array, expectedDigest?: Uint8Array): OtsStatus {
  try {
    const proof = parseOtsProof(bytes);
    if (expectedDigest && !bytesEqual(proof.digest, expectedDigest)) {
      return { status: "error", message: "Proof digest does not match the expected digest" };
    }
    const pending = new Set<string>();
    const bitcoin: BitcoinAttestationInfo[] = [];
    collectStatus(proof.timestamp, pending, bitcoin);
    if (bitcoin.length > 0) {
      return { status: "confirmed", bitcoin: bitcoin.sort((a, b) => a.height - b.height) };
    }
    if (pending.size > 0) return { status: "pending", calendars: [...pending] };
    return { status: "error", message: "Proof has no supported attestations" };
  } catch (error) {
    if (error instanceof OtsError) return { status: "error", message: error.message };
    throw error;
  }
}

export function toReportedTimestampState(status: OtsStatus): ReportedTimestampState {
  return status.status === "error" ? status : { status: status.status };
}

/** Builds the contract's verifyTimestamp: each claimed block is checked against a header source. */
export function createTimestampVerifier(
  lookup: BlockHeaderLookup,
): (input: TimestampVerificationInput) => Promise<VerifiedTimestamp> {
  return async ({ evidence, expectedDigest }) => {
    let status: OtsStatus;
    try {
      const proof = decodeBase64Url(evidence.proof);
      if (proof === null) return { status: "error", message: "Timestamp proof is not canonical base64url" };
      status = inspectOtsProof(proof, hexToBytes(expectedDigest));
    } catch (error) {
      return { status: "error", message: error instanceof Error ? error.message : String(error) };
    }
    if (status.status === "pending") return { status: "pending" };
    if (status.status === "error") return status;

    const [earliest] = status.bitcoin;
    if (!earliest) return { status: "error", message: "Proof has no Bitcoin attestation" };
    let header: BlockHeader;
    try {
      header = await lookup(earliest.height);
    } catch {
      return { status: "not_checked", reason: "verification_unavailable" };
    }
    if (header.merkleRoot.toLowerCase() !== earliest.merkleRoot) {
      return { status: "error", message: `Merkle root mismatch at block ${earliest.height}` };
    }
    return {
      status: "confirmed",
      blockHeight: earliest.height,
      blockHash: header.hash.toLowerCase(),
      blockTime: new Date(header.time * 1000).toISOString(),
    };
  };
}
