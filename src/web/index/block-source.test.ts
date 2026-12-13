import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createBlockHeaderLookup } from "./block-source.ts";

const HASH = "000000000000000000010538edbfd2d5b809a33dd83f284aeea41c6d0d96968a";
const HEADER =
  "00a0ab20247d4d9f582f9750344cdf62c46d81d046be960340960100000000000000000070f96945530651135839d8adc3f40e595118ec74c7ad81a3d17bb022e554fb0c937f4268743702177ad05f92";

function fakeFetch(routes: Record<string, string | number>) {
  const calls: string[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const path = String(input).replace("https://blocks.test/api", "");
    if (init?.cache !== "no-store") throw new Error(`request for ${path} may be served from cache`);
    calls.push(path);
    const reply = routes[path];
    if (reply === undefined) return new Response("not found", { status: 404 });
    if (typeof reply === "number") return new Response("", { status: reply });
    return new Response(reply, { status: 200 });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const options = (fetch: typeof globalThis.fetch) => ({ fetch, baseUrl: "https://blocks.test/api" });

describe("createBlockHeaderLookup", () => {
  it("returns a verified header, asking again each time", async () => {
    const { fetch, calls } = fakeFetch({ "/block-height/900000": HASH, [`/block/${HASH}/header`]: `${HEADER}\n` });
    const lookup = createBlockHeaderLookup(options(fetch));
    const header = await lookup(900000);
    assert.equal(header.hash, HASH);
    assert.equal(header.merkleRoot, "0cfb54e522b07bd1a381adc774ec1851590ef4c3add83958135106534569f970");
    assert.deepEqual(await lookup(900000), header);
    assert.equal(calls.length, 4);
  });

  it("rejects a header that does not belong to the hash the source named", async () => {
    const other = "00000000000000000000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const { fetch } = fakeFetch({ "/block-height/900000": other, [`/block/${other}/header`]: HEADER });
    await assert.rejects(createBlockHeaderLookup(options(fetch))(900000), /hashes to/);
  });

  it("rejects error statuses, malformed hashes and oversized replies", async () => {
    for (const routes of [
      { "/block-height/1": 503 },
      { "/block-height/1": "<html>" },
      { "/block-height/1": "0".repeat(300) },
    ]) {
      await assert.rejects(createBlockHeaderLookup(options(fakeFetch(routes).fetch))(1));
    }
  });

  it("rejects invalid heights without a request", async () => {
    const { fetch, calls } = fakeFetch({});
    await assert.rejects(createBlockHeaderLookup(options(fetch))(-1), /Invalid block height/);
    assert.equal(calls.length, 0);
  });
});

describe("createBlockHeaderLookup reply cap", () => {
  it("stops reading a reply as soon as it passes the cap", async () => {
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(64).fill(0x30));
      },
    });
    const fetch = (async () => new Response(endless, { status: 200 })) as typeof globalThis.fetch;
    await assert.rejects(createBlockHeaderLookup({ fetch, baseUrl: "https://blocks.test/api" })(1), /too long/);
    assert.ok(pulled < 10, `pulled ${pulled} chunks`);
  });
});
