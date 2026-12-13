import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { after, before, describe, it } from "node:test";
import { RateLimiter } from "./rate-limit.ts";
import { get, manifestWith, pendingStamp, post, rawRequest, searchPath, startServer, stop } from "./server.fixture.ts";
import type { Harness } from "./server.fixture.ts";

describe("malformed requests", () => {
  it("answers an unparseable URL with 400 and keeps serving", async () => {
    const harness = await startServer();
    try {
      const reply = await rawRequest(harness.base, "GET //[ HTTP/1.1");
      assert.match(reply, /^HTTP\/1\.1 400 /);
      assert.deepEqual(await get(harness.base, "/health"), { status: 200, json: { ok: true } });
    } finally {
      await stop(harness);
    }
  });
});

describe("rate limiting", () => {
  it("counts requests per client in fixed windows", () => {
    const limiter = new RateLimiter({ limit: 2, windowMs: 60_000 });
    assert.deepEqual([limiter.take("a", 0), limiter.take("a", 1_000), limiter.take("a", 2_000)], [0, 0, 58]);
    assert.equal(limiter.take("b", 2_000), 0);
    assert.equal(limiter.take("a", 60_000), 0);
    assert.throws(() => new RateLimiter({ limit: 0, windowMs: 1 }), RangeError);
  });

  it("answers 429 with Retry-After once a client exceeds the registration limit", async () => {
    let clock = Date.parse("2026-12-13T17:00:00.000Z");
    const harness = await startServer(pendingStamp, undefined, () => new Date(clock), undefined, {
      rateLimits: { register: { limit: 2, windowMs: 60_000 } },
      clientKey: (request) => String(request.headers["x-test-client"] ?? "default"),
    });
    try {
      const body = JSON.stringify(await manifestWith("00000000000000e0"));
      const send = (client: string) =>
        fetch(`${harness.base}/manifests`, { method: "POST", headers: { "x-test-client": client }, body });
      assert.deepEqual([(await send("a")).status, (await send("a")).status], [201, 200]);
      const limited = await send("a");
      assert.equal(limited.status, 429);
      assert.equal(limited.headers.get("retry-after"), "60");
      assert.equal(((await limited.json()) as any).error.code, "registration_rejected");
      assert.equal((await send("b")).status, 200);
      clock += 60_000;
      assert.equal((await send("a")).status, 200);
    } finally {
      await stop(harness);
    }
  });

  it("limits searches separately from registrations", async () => {
    const harness = await startServer(pendingStamp, undefined, undefined, undefined, {
      rateLimits: { search: { limit: 1, windowMs: 60_000 } },
    });
    try {
      assert.equal((await get(harness.base, searchPath())).status, 200);
      const limited = await get(harness.base, searchPath());
      assert.equal(limited.status, 429);
      assert.equal(limited.json.ok, false);
      assert.equal((await post(harness.base, JSON.stringify(await manifestWith("00000000000000e1")))).status, 201);
      assert.equal((await get(harness.base, "/health")).status, 200);
    } finally {
      await stop(harness);
    }
  });
});

describe("website", () => {
  let directory: string;
  let harness: Harness;
  before(async () => {
    directory = await mkdtemp(join(tmpdir(), "ogproof-web-"));
    const site = join(directory, "site");
    await mkdir(join(site, "assets"), { recursive: true });
    await writeFile(join(site, "index.html"), "<!doctype html><title>ogproof</title>");
    await writeFile(join(site, "assets", "app-abc123.js"), "console.log(1);");
    await writeFile(join(directory, "secret.txt"), "outside the site");
    harness = await startServer(pendingStamp, undefined, undefined, undefined, { staticDir: site });
  });
  after(async () => {
    await stop(harness);
    await rm(directory, { recursive: true, force: true });
  });

  it("serves the entry page with a content security policy and no caching", async () => {
    const response = await fetch(`${harness.base}/`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(response.headers.get("cache-control"), "no-cache");
    assert.match(response.headers.get("content-security-policy") ?? "", /script-src 'self'/);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(await response.text(), "<!doctype html><title>ogproof</title>");
  });

  it("serves hashed assets as immutable", async () => {
    const response = await fetch(`${harness.base}/assets/app-abc123.js`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "text/javascript; charset=utf-8");
    assert.match(response.headers.get("cache-control") ?? "", /immutable/);
  });

  it("answers HEAD without a body", async () => {
    const response = await fetch(`${harness.base}/index.html`, { method: "HEAD" });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-length"), "37");
    assert.equal(await response.text(), "");
  });

  it("never serves files outside the site", async () => {
    for (const path of ["/../secret.txt", "/%2e%2e/secret.txt", "/assets/%2e%2e/%2e%2e/secret.txt", "/%2e%2e%2fsecret.txt"]) {
      const reply = await rawRequest(harness.base, `GET ${path} HTTP/1.1`);
      assert.doesNotMatch(reply, /outside the site/, path);
      assert.match(reply, /^HTTP\/1\.1 (404|400) /, path);
    }
    assert.equal((await rawRequest(harness.base, "GET /%E0%A4%A HTTP/1.1")).split(" ")[1], "400");
  });

  it("returns 404 for missing files, directories and unknown types", async () => {
    assert.equal((await fetch(`${harness.base}/missing.html`)).status, 404);
    assert.equal((await fetch(`${harness.base}/assets`)).status, 404);
    assert.equal((await fetch(`${harness.base}/index.php`)).status, 404);
  });

  it("keeps the API working alongside the site, under /api only for unknown API paths", async () => {
    assert.deepEqual(await get(harness.base, "/api/health"), { status: 200, json: { ok: true } });
    assert.equal((await get(harness.base, searchPath())).status, 200);
    assert.equal((await fetch(`${harness.base}/api/index.html`)).status, 404);
  });
});
