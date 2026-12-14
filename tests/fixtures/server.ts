// Shared setup for the index server tests: a signer, a fake calendar, manifests
// and a server on a random local port.
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";
import type { GridSize, Manifest, TileDescriptor } from "#contract";
import { createLocalSigner, createManifest, stampDigest, supportedProfile } from "#registry";
import { createRequestListener, type ServerOptions } from "../../src/server/app.ts";
import { ManifestStore } from "../../src/server/store.ts";
import type { StampFunction } from "../../src/server/timestamps.ts";

export const SIGNER = createLocalSigner(new Uint8Array(32).fill(3));
export const CALENDAR = "https://calendar.example";

export function pendingAttestation(): Uint8Array {
  const uri = new TextEncoder().encode(CALENDAR);
  const payload = concatBytes(Uint8Array.of(uri.length), uri);
  return concatBytes(Uint8Array.of(0x00), hexToBytes("83dfe30d2ef90c8e"), Uint8Array.of(payload.length), payload);
}

export const fakeCalendar = (async () => new Response(new Uint8Array(pendingAttestation()))) as unknown as typeof fetch;

let stampCalls = 0;

/** Calls to pendingStamp so far, for tests that count stamping attempts. */
export const stampCount = (): number => stampCalls;
export const pendingStamp: StampFunction = async (digest) => {
  stampCalls += 1;
  return (await stampDigest(digest, { calendars: [CALENDAR], fetch: fakeCalendar })).proof;
};

export async function manifestWith(globalHash: string, size: GridSize = 8, seed = 0): Promise<Manifest> {
  const tiles: TileDescriptor[] = Array.from({ length: size * size }, (_, index) => ({
    index,
    structureHash: bytesToHex(sha256(Uint8Array.of(index, seed))).slice(0, 16),
    meanRgb: [index % 256, 10, 20],
    stdRgb: [5, 6, 7],
    lumaVariance: index,
  }));
  const result = await createManifest({
    fingerprints: { profile: supportedProfile(size), globalHash, tiles },
    signer: SIGNER,
  });
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

export interface Harness {
  readonly base: string;
  readonly store: ManifestStore;
  readonly server: Server;
}

export async function startServer(
  stamp: StampFunction = pendingStamp,
  maxBodyBytes?: number,
  now: () => Date = () => new Date("2026-12-13T17:00:00.000Z"),
  store: ManifestStore = new ManifestStore(":memory:"),
  extra: Partial<ServerOptions> = {},
): Promise<Harness> {
  const server = createServer(createRequestListener({ store, stamp, now, ...(maxBodyBytes ? { maxBodyBytes } : {}), ...extra }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}`, store, server };
}

export async function stop(harness: Harness): Promise<void> {
  harness.server.close();
  await once(harness.server, "close");
  harness.store.close();
}

export async function post(base: string, body: string, path = "/manifests"): Promise<{ status: number; json: any }> {
  const response = await fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body });
  return { status: response.status, json: await response.json() };
}

export async function get(base: string, path: string): Promise<{ status: number; json: any }> {
  const response = await fetch(`${base}${path}`);
  return { status: response.status, json: await response.json() };
}

export function searchPath(overrides: Record<string, string> = {}): string {
  const params = new URLSearchParams({
    globalHash: "0000000000000000",
    profileId: "ogproof-image",
    profileVersion: "1",
    gridSize: "8",
    maxDistance: "64",
    limit: "20",
    ...overrides,
  });
  return `/search?${params}`;
}

/** Sends one raw HTTP/1.1 request line, for paths fetch would normalize. */
export function rawRequest(base: string, requestLine: string): Promise<string> {
  const { hostname, port } = new URL(base);
  return new Promise((resolve, reject) => {
    const socket = connect(Number(port), hostname, () => {
      socket.write(`${requestLine}\r\nHost: ${hostname}\r\nConnection: close\r\n\r\n`);
    });
    let data = "";
    socket.on("data", (chunk) => (data += chunk.toString()));
    socket.on("end", () => resolve(data));
    socket.on("error", reject);
  });
}
