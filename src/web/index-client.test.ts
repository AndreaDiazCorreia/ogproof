import assert from "node:assert/strict";
import { test } from "node:test";
import type { Manifest, Result, SearchQuery } from "#contract";
import { createIndexClient, MAX_RESPONSE_BYTES } from "./index-client.ts";

const ID = "a".repeat(64);
// The client reads only the ID from the manifest; the rest is sent as is.
const manifest = { registrationId: ID, signature: "sig", tiles: [] } as unknown as Manifest;

const receipt = {
  status: "registered",
  registrationId: ID,
  disposition: "created",
  receivedAt: "2026-12-13T17:00:00.000Z",
  reportedTimestamp: { status: "pending" },
};

const query: SearchQuery = {
  globalHash: "0123456789abcdef",
  profileId: "ogproof-image",
  profileVersion: 1,
  gridSize: 8,
  maxDistance: 12,
  limit: 20,
};

function answering(body: unknown, status = 200) {
  const requests: { url: string; init: RequestInit }[] = [];
  const client = createIndexClient({
    fetch: async (url, init) => {
      requests.push({ url, init });
      return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    },
  });
  return { client, requests };
}

const codeOf = (result: Result<unknown>) => (result.ok ? "ok" : result.error.code);

test("posts the raw manifest to the same-origin API and accepts a matching receipt", async () => {
  const { client, requests } = answering({ ok: true, value: receipt }, 201);
  assert.deepEqual(await client.register(manifest), { ok: true, value: receipt });
  const [{ url, init }] = requests as [(typeof requests)[number]];
  assert.equal(url, "/api/manifests");
  assert.equal(init.method, "POST");
  assert.equal(init.body, JSON.stringify(manifest));
  assert.equal(init.redirect, "error");
  assert.equal(init.credentials, "omit");

  const known = { ...receipt, disposition: "already_exists" };
  assert.equal(codeOf(await answering({ ok: true, value: known }).client.register(manifest)), "ok");
  const failed = { ...receipt, reportedTimestamp: { status: "error", message: "calendars down" } };
  assert.deepEqual(await answering({ ok: true, value: failed }, 201).client.register(manifest), {
    ok: true,
    value: failed,
  });
});

test("rejects every nonconforming acknowledgment", async () => {
  const changes: readonly object[] = [
    { registrationId: "b".repeat(64) },
    { status: "pending" },
    { disposition: "already_exists" },
    { disposition: "replaced" },
    { receivedAt: "2026-12-13" },
    { receivedAt: "2026-02-30T00:00:00.000Z" },
    { receivedAt: 0 },
    { reportedTimestamp: { status: "verified" } },
    { reportedTimestamp: { status: "error" } },
    { reportedTimestamp: { status: "pending", blockHeight: 1 } },
    { reportedTimestamp: null },
    { extra: true },
    { receivedAt: undefined },
  ];
  for (const change of changes) {
    const { client } = answering({ ok: true, value: { ...receipt, ...change } }, 201);
    assert.equal(codeOf(await client.register(manifest)), "invalid_response", JSON.stringify(change));
  }
});

test("rejects bodies that are not a strict Result envelope", async () => {
  const good = JSON.stringify({ ok: true, value: receipt });
  const cases: readonly [unknown, number][] = [
    ["", 500],
    ["<!doctype html>", 404],
    ["null", 201],
    [good.slice(0, -1), 201],
    [good.replace('"ok":true', '"ok":false,"ok":true'), 201],
    [{ ok: true, value: receipt, extra: 1 }, 201],
    [{ ok: "true", value: receipt }, 201],
    [{ ok: true, value: receipt }, 500],
    [{ ok: false, error: { code: "registration_rejected", message: "no" } }, 200],
    [{ ok: false, error: { code: "made_up", message: "no" } }, 400],
    [`${good}${" ".repeat(MAX_RESPONSE_BYTES)}`, 201],
  ];
  for (const [body, status] of cases) {
    const { client } = answering(body, status);
    assert.equal(codeOf(await client.register(manifest)), "invalid_response", String(status));
  }
});

test("passes a typed server error on", async () => {
  const error = { code: "invalid_signature", message: "Signature does not verify" };
  const { client } = answering({ ok: false, error }, 400);
  assert.deepEqual(await client.register(manifest), { ok: false, error });
});

test("reports an unreachable server and a silent one as network errors", async () => {
  const offline = createIndexClient({ fetch: () => Promise.reject(new TypeError("fetch failed")) });
  assert.deepEqual(await offline.register(manifest), {
    ok: false,
    error: { code: "network_error", message: "The index server could not be reached." },
  });

  const aborted = (signal: AbortSignal) => signal.reason as Error;
  const silent = createIndexClient({
    timeoutMs: 10,
    fetch: (_url, { signal }) =>
      new Promise((_resolve, reject) => signal!.addEventListener("abort", () => reject(aborted(signal!)))),
  });
  const stalled = createIndexClient({
    timeoutMs: 10,
    // Headers arrive, the body never does.
    fetch: async (_url, { signal }) =>
      new Response(
        new ReadableStream({
          start: (body) => signal!.addEventListener("abort", () => body.error(aborted(signal!))),
        }),
      ),
  });
  for (const client of [silent, stalled]) {
    assert.deepEqual(await client.search(query), {
      ok: false,
      error: { code: "network_error", message: "The index server did not answer in time." },
    });
  }
});

test("searches with exactly the six contract parameters and no image data", async () => {
  const value = { candidates: [{ anything: true }], truncated: true };
  const { client, requests } = answering({ ok: true, value });
  assert.deepEqual(await client.search(query), { ok: true, value });
  const url = new URL(requests[0]!.url, "http://localhost");
  assert.equal(url.pathname, "/api/search");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    globalHash: "0123456789abcdef",
    profileId: "ogproof-image",
    profileVersion: "1",
    gridSize: "8",
    maxDistance: "12",
    limit: "20",
  });
  assert.equal(requests[0]!.init.method, "GET");
  assert.equal(requests[0]!.init.body, undefined);
});

test("rejects a malformed search envelope instead of reporting no results", async () => {
  const cases: readonly [unknown, number][] = [
    [{ candidates: [], truncated: false }, 201],
    [{ candidates: [] }, 200],
    [{ candidates: {}, truncated: false }, 200],
    [{ candidates: [], truncated: "no" }, 200],
    [{ candidates: [], truncated: false, total: 0 }, 200],
    [{ candidates: Array.from({ length: 21 }, () => ({})), truncated: false }, 200],
  ];
  for (const [value, status] of cases) {
    const { client } = answering({ ok: true, value }, status);
    assert.equal(codeOf(await client.search(query)), "invalid_response", JSON.stringify(value).slice(0, 80));
  }
});
