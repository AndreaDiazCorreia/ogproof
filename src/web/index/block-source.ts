// Block headers for checking OpenTimestamps proofs in the browser. The source is
// trusted only for which block is at a height, as a block explorer: each header is
// checked against its hash and proof of work before its merkle root is used.
import { verifyBlockHeader } from "#registry";
import type { BlockHeaderLookup } from "#registry";
import { readCapped } from "./index-client.ts";

export const BLOCK_SOURCE_ORIGIN = "https://mempool.space";
export const BLOCK_SOURCE_TIMEOUT_MS = 10_000;
const MAX_REPLY_BYTES = 200;

export interface BlockSourceOptions {
  readonly fetch: typeof fetch;
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
}

/**
 * Every failure throws, which the timestamp verifier reports as not checked. Nothing is
 * cached: the block at a height can change in a reorganization.
 */
export function createBlockHeaderLookup({
  fetch,
  baseUrl = `${BLOCK_SOURCE_ORIGIN}/api`,
  timeoutMs = BLOCK_SOURCE_TIMEOUT_MS,
}: BlockSourceOptions): BlockHeaderLookup {
  async function text(path: string): Promise<string> {
    const response = await fetch(`${baseUrl}${path}`, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) throw new Error(`Block source answered ${response.status} for ${path}`);
    const bytes = await readCapped(response, MAX_REPLY_BYTES);
    if (bytes === null) throw new Error(`Block source reply too long for ${path}`);
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim();
  }

  return async (height) => {
    if (!Number.isSafeInteger(height) || height < 0) throw new Error(`Invalid block height ${height}`);
    const hash = await text(`/block-height/${height}`);
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error(`Block source returned no hash for height ${height}`);
    return verifyBlockHeader(await text(`/block/${hash}/header`), hash);
  };
}
