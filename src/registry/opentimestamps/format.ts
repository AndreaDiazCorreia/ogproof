// The OpenTimestamps proof format: parsing, serialization and merging of
// timestamp trees. No network access.
import { ripemd160, sha1 } from "@noble/hashes/legacy.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";

const HEADER = concatBytes(
  Uint8Array.of(0x00),
  new TextEncoder().encode("OpenTimestamps"),
  Uint8Array.of(0x00, 0x00),
  new TextEncoder().encode("Proof"),
  Uint8Array.of(0x00, 0xbf, 0x89, 0xe2, 0xe8, 0x84, 0xe8, 0x92, 0x94),
);
const MAJOR_VERSION = 1;
export const DIGEST_LENGTH = 32;
const MAX_MSG_LENGTH = 4096;
const MAX_PAYLOAD_LENGTH = 8192;
const MAX_URI_LENGTH = 1000;
const MAX_DEPTH = 256;
const URI_PATTERN = /^[A-Za-z0-9._/:-]+$/;

const TAG_ATTESTATION = 0x00;
const TAG_FORK = 0xff;
const OP_TAGS = {
  sha1: 0x02,
  ripemd160: 0x03,
  sha256: 0x08,
  keccak256: 0x67,
  append: 0xf0,
  prepend: 0xf1,
} as const;
const PENDING_TAG = "83dfe30d2ef90c8e";
const BITCOIN_TAG = "0588960d73d71901";

export type OtsOperation =
  | { readonly kind: "sha1" | "ripemd160" | "sha256" | "keccak256" }
  | { readonly kind: "append" | "prepend"; readonly arg: Uint8Array };

export type OtsAttestation =
  | { readonly kind: "pending"; readonly uri: string }
  | { readonly kind: "bitcoin"; readonly height: number }
  | { readonly kind: "unknown"; readonly tag: Uint8Array; readonly payload: Uint8Array };

export interface OtsTimestamp {
  readonly msg: Uint8Array;
  readonly attestations: OtsAttestation[];
  readonly branches: { readonly op: OtsOperation; readonly child: OtsTimestamp }[];
}

/** A detached proof over a SHA-256 digest, the only file hash ogproof produces. */
export interface OtsProof {
  readonly digest: Uint8Array;
  readonly timestamp: OtsTimestamp;
}

export class OtsError extends Error {
  override name = "OtsError";
}

class Reader {
  #bytes: Uint8Array;
  #pos = 0;

  constructor(bytes: Uint8Array) {
    this.#bytes = bytes;
  }

  byte(): number {
    const value = this.#bytes[this.#pos];
    if (value === undefined) throw new OtsError("Unexpected end of proof");
    this.#pos += 1;
    return value;
  }

  bytes(length: number): Uint8Array {
    if (this.#pos + length > this.#bytes.length) throw new OtsError("Unexpected end of proof");
    const value = this.#bytes.slice(this.#pos, this.#pos + length);
    this.#pos += length;
    return value;
  }

  varuint(): number {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      if (shift > 49) throw new OtsError("Varuint too large");
      const byte = this.byte();
      value += (byte & 0x7f) * 2 ** shift;
      if ((byte & 0x80) === 0) return value;
    }
  }

  varbytes(maxLength: number): Uint8Array {
    const length = this.varuint();
    if (length > maxLength) throw new OtsError(`Field longer than ${maxLength} bytes`);
    return this.bytes(length);
  }

  assertEnd(): void {
    if (this.#pos !== this.#bytes.length) throw new OtsError("Trailing bytes after proof");
  }
}

class Writer {
  #chunks: Uint8Array[] = [];

  byte(value: number): void {
    this.#chunks.push(Uint8Array.of(value));
  }

  bytes(value: Uint8Array): void {
    this.#chunks.push(value);
  }

  varuint(value: number): void {
    if (!Number.isSafeInteger(value) || value < 0) throw new OtsError("Invalid varuint");
    let rest = value;
    while (rest >= 0x80) {
      this.byte((rest % 0x80) | 0x80);
      rest = Math.floor(rest / 0x80);
    }
    this.byte(rest);
  }

  varbytes(value: Uint8Array): void {
    this.varuint(value.length);
    this.bytes(value);
  }

  result(): Uint8Array {
    return concatBytes(...this.#chunks);
  }
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

export function emptyTimestamp(msg: Uint8Array): OtsTimestamp {
  return { msg, attestations: [], branches: [] };
}

function applyOperation(op: OtsOperation, msg: Uint8Array): Uint8Array {
  let result: Uint8Array;
  switch (op.kind) {
    case "sha1":
      result = sha1(msg);
      break;
    case "ripemd160":
      result = ripemd160(msg);
      break;
    case "sha256":
      result = sha256(msg);
      break;
    case "keccak256":
      result = keccak_256(msg);
      break;
    case "append":
      result = concatBytes(msg, op.arg);
      break;
    case "prepend":
      result = concatBytes(op.arg, msg);
      break;
  }
  if (result.length > MAX_MSG_LENGTH) throw new OtsError("Operation result too long");
  return result;
}

function readOperation(reader: Reader, tag: number): OtsOperation {
  switch (tag) {
    case OP_TAGS.sha1:
      return { kind: "sha1" };
    case OP_TAGS.ripemd160:
      return { kind: "ripemd160" };
    case OP_TAGS.sha256:
      return { kind: "sha256" };
    case OP_TAGS.keccak256:
      return { kind: "keccak256" };
    case OP_TAGS.append:
    case OP_TAGS.prepend: {
      const arg = reader.varbytes(MAX_MSG_LENGTH);
      if (arg.length === 0) throw new OtsError("Empty operation argument");
      return { kind: tag === OP_TAGS.append ? "append" : "prepend", arg };
    }
    default:
      throw new OtsError(`Unsupported operation tag 0x${tag.toString(16).padStart(2, "0")}`);
  }
}

function readAttestation(reader: Reader): OtsAttestation {
  const tag = reader.bytes(8);
  const payload = reader.varbytes(MAX_PAYLOAD_LENGTH);
  const payloadReader = new Reader(payload);
  switch (bytesToHex(tag)) {
    case PENDING_TAG: {
      const uri = new TextDecoder().decode(payloadReader.varbytes(MAX_URI_LENGTH));
      payloadReader.assertEnd();
      if (!URI_PATTERN.test(uri)) throw new OtsError("Invalid calendar URI in attestation");
      return { kind: "pending", uri };
    }
    case BITCOIN_TAG: {
      const height = payloadReader.varuint();
      payloadReader.assertEnd();
      return { kind: "bitcoin", height };
    }
    default:
      return { kind: "unknown", tag, payload };
  }
}

function readTimestamp(reader: Reader, msg: Uint8Array, depth: number): OtsTimestamp {
  if (depth > MAX_DEPTH) throw new OtsError("Proof nested too deeply");
  const node = emptyTimestamp(msg);
  const readItem = (tag: number): void => {
    if (tag === TAG_ATTESTATION) {
      node.attestations.push(readAttestation(reader));
      return;
    }
    const op = readOperation(reader, tag);
    node.branches.push({ op, child: readTimestamp(reader, applyOperation(op, msg), depth + 1) });
  };
  let tag = reader.byte();
  while (tag === TAG_FORK) {
    readItem(reader.byte());
    tag = reader.byte();
  }
  readItem(tag);
  return node;
}

function writeAttestation(writer: Writer, attestation: OtsAttestation): void {
  writer.byte(TAG_ATTESTATION);
  const payload = new Writer();
  switch (attestation.kind) {
    case "pending":
      writer.bytes(hexToBytes(PENDING_TAG));
      payload.varbytes(new TextEncoder().encode(attestation.uri));
      break;
    case "bitcoin":
      writer.bytes(hexToBytes(BITCOIN_TAG));
      payload.varuint(attestation.height);
      break;
    case "unknown":
      writer.bytes(attestation.tag);
      payload.bytes(attestation.payload);
      break;
  }
  writer.varbytes(payload.result());
}

function writeTimestamp(writer: Writer, node: OtsTimestamp): void {
  const items = [
    ...node.attestations.map((attestation) => () => writeAttestation(writer, attestation)),
    ...node.branches.map(({ op, child }) => () => {
      writer.byte(OP_TAGS[op.kind]);
      if (op.kind === "append" || op.kind === "prepend") writer.varbytes(op.arg);
      writeTimestamp(writer, child);
    }),
  ];
  if (items.length === 0) throw new OtsError("Timestamp node without attestations or operations");
  items.forEach((writeItem, index) => {
    if (index < items.length - 1) writer.byte(TAG_FORK);
    writeItem();
  });
}

function sameOperation(a: OtsOperation, b: OtsOperation): boolean {
  if (a.kind !== b.kind) return false;
  if ("arg" in a && "arg" in b) return bytesEqual(a.arg, b.arg);
  return true;
}

function sameAttestation(a: OtsAttestation, b: OtsAttestation): boolean {
  if (a.kind === "pending" && b.kind === "pending") return a.uri === b.uri;
  if (a.kind === "bitcoin" && b.kind === "bitcoin") return a.height === b.height;
  if (a.kind === "unknown" && b.kind === "unknown") {
    return bytesEqual(a.tag, b.tag) && bytesEqual(a.payload, b.payload);
  }
  return false;
}

/** Adds the attestations and branches of source that target lacks; returns whether it changed. */
export function mergeTimestamp(target: OtsTimestamp, source: OtsTimestamp): boolean {
  if (!bytesEqual(target.msg, source.msg)) throw new OtsError("Cannot merge different messages");
  let changed = false;
  for (const attestation of source.attestations) {
    if (!target.attestations.some((existing) => sameAttestation(existing, attestation))) {
      target.attestations.push(attestation);
      changed = true;
    }
  }
  for (const branch of source.branches) {
    const existing = target.branches.find(({ op }) => sameOperation(op, branch.op));
    if (existing) {
      changed = mergeTimestamp(existing.child, branch.child) || changed;
    } else {
      target.branches.push(branch);
      changed = true;
    }
  }
  return changed;
}

export function parseOtsProof(bytes: Uint8Array): OtsProof {
  const reader = new Reader(bytes);
  if (!bytesEqual(reader.bytes(HEADER.length), HEADER)) {
    throw new OtsError("Not an OpenTimestamps proof");
  }
  const version = reader.varuint();
  if (version !== MAJOR_VERSION) throw new OtsError(`Unsupported proof version ${version}`);
  if (reader.byte() !== OP_TAGS.sha256) throw new OtsError("Only SHA-256 file digests are supported");
  const digest = reader.bytes(DIGEST_LENGTH);
  const timestamp = readTimestamp(reader, digest, 0);
  reader.assertEnd();
  return { digest, timestamp };
}

export function serializeOtsProof(proof: OtsProof): Uint8Array {
  if (proof.digest.length !== DIGEST_LENGTH) throw new OtsError("Digest must be 32 bytes");
  const writer = new Writer();
  writer.bytes(HEADER);
  writer.varuint(MAJOR_VERSION);
  writer.byte(OP_TAGS.sha256);
  writer.bytes(proof.digest);
  writeTimestamp(writer, proof.timestamp);
  return writer.result();
}

/** Reads a bare timestamp tree for msg, as calendars return it, with no trailing bytes. */
export function parseTimestamp(bytes: Uint8Array, msg: Uint8Array): OtsTimestamp {
  const reader = new Reader(bytes);
  const timestamp = readTimestamp(reader, msg, 0);
  reader.assertEnd();
  return timestamp;
}
