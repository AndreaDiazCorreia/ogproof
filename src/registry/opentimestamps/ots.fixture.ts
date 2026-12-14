// Shared setup for the OpenTimestamps tests: a digest, fake calendars and
// hand-built calendar responses.
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, hexToBytes } from "@noble/hashes/utils.js";
import { stampDigest } from "./calendar.ts";

export const DIGEST = sha256(new TextEncoder().encode("ogproof test record"));
export const NONCE = new Uint8Array(16).fill(7);
export const CALENDAR_A = "https://a.example";
export const CALENDAR_B = "https://b.example";

export function varuint(value: number): Uint8Array {
  const out: number[] = [];
  let rest = value;
  while (rest >= 0x80) {
    out.push((rest % 0x80) | 0x80);
    rest = Math.floor(rest / 0x80);
  }
  out.push(rest);
  return Uint8Array.from(out);
}

export function varbytes(bytes: Uint8Array): Uint8Array {
  return concatBytes(varuint(bytes.length), bytes);
}

export function pendingResponse(uri: string): Uint8Array {
  const payload = varbytes(new TextEncoder().encode(uri));
  return concatBytes(Uint8Array.of(0x00), hexToBytes("83dfe30d2ef90c8e"), varbytes(payload));
}

export function bitcoinResponse(height: number): Uint8Array {
  const attestation = concatBytes(
    Uint8Array.of(0x00),
    hexToBytes("0588960d73d71901"),
    varbytes(varuint(height)),
  );
  return concatBytes(Uint8Array.of(0x08), attestation);
}

export function reply(bytes: Uint8Array): Response {
  return new Response(new Uint8Array(bytes));
}

export interface FakeCall {
  readonly url: string;
  readonly method: string;
}

export function fakeFetch(routes: Record<string, () => Response>, calls: FakeCall[] = []): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET" });
    const route = Object.entries(routes).find(([prefix]) => url.startsWith(prefix));
    if (!route) return new Response(null, { status: 404 });
    return route[1]();
  }) as typeof fetch;
}

export function tipOf(digest: Uint8Array, nonce: Uint8Array): Uint8Array {
  return sha256(concatBytes(digest, nonce));
}

export async function pendingProof(): Promise<Uint8Array> {
  const result = await stampDigest(DIGEST, {
    calendars: [CALENDAR_A],
    nonce: NONCE,
    fetch: fakeFetch({ [CALENDAR_A]: () => reply(pendingResponse(CALENDAR_A)) }),
  });
  return result.proof;
}
