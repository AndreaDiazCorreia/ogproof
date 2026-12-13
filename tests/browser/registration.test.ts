import assert from "node:assert/strict";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { withChromium } from "../../scripts/chromium.ts";
import type { BrowserPage } from "../../scripts/chromium.ts";
import { fingerprintImage } from "#engine";
import { createManifest } from "#registry";
import { encodeJpeg, render } from "../../src/cli/smoke.ts";
import { APP_PROFILE } from "../../src/web/config/app-config.ts";
import { post, SIGNER, startServer, stop } from "../fixtures/server.ts";

async function waitFor(condition: () => Promise<unknown>, message: string): Promise<void> {
  const end = Date.now() + 15_000;
  while (!(await condition())) {
    if (Date.now() >= end) assert.fail(message);
    await delay(50);
  }
}

const photo = join(import.meta.dirname, "../../demos/photos/original1.jpg");

async function pickFile(page: BrowserPage, selector: string, file: string): Promise<void> {
  const { root } = await page.call("DOM.getDocument") as { root: { nodeId: number } };
  const { nodeId } = await page.call("DOM.querySelector", { nodeId: root.nodeId, selector }) as { nodeId: number };
  await page.call("DOM.setFileInputFiles", { nodeId, files: [file] });
}

test("StrictMode retries a pending publication once after reload and shows the verified result", async () => {
  const harness = await startServer();
  let posts = 0;
  harness.server.on("request", (request) => {
    if (request.method === "POST") posts++;
  });
  try {
    await withChromium(async (page) => {
      const { evaluate, call } = page;
      const until = (expression: string) => waitFor(() => evaluate(expression), expression);
      await pickFile(page, "#register-photo", photo);
      await until('!!document.querySelector("#registration-id")');
      const id = await evaluate('document.querySelector("#registration-id").textContent');
      assert.ok(typeof id === "string");

      await call("Network.enable");
      await call("Network.setBlockedURLs", { urls: ["*/api/manifests"] });
      await evaluate('document.querySelector("#publish").click()');
      await until('!!document.querySelector("#pending-send:enabled")');
      assert.equal(posts, 0);

      await call("Network.setBlockedURLs", { urls: [] });
      await call("Page.reload");
      await waitFor(async () => posts > 0, "The persisted registration was not retried.");
      await until('!!document.querySelector("#tab-verify") && !document.querySelector("#pending")');
      await evaluate('document.querySelector("#tab-verify").click()');
      await until('!document.querySelector("#screen-verify").hidden');
      await pickFile(page, "#verify-photo", photo);
      await until('document.querySelector("#headline")?.textContent === "Fingerprint matches"');
      await until('document.querySelector("#record-timestamp")?.dataset.state === "pending"');
      assert.equal(await evaluate('document.querySelector("#record-id").textContent'), id);
      assert.equal(await evaluate('document.querySelectorAll("#regions button").length'), 64);
      assert.equal(await evaluate('document.querySelector("#reference-box").open'), false);
      await evaluate('document.querySelector("#regions button").click()');
      await until('!!document.querySelector("#inspector-close")');
      await evaluate('document.querySelector("#inspector-close").click()');
      await until('document.activeElement === document.querySelector("#regions button")');
      await evaluate('document.querySelector("#reference-summary").click()');
      await until('document.querySelector("#reference-box").open');
      await evaluate('document.querySelector("#source-bundle").click()');
      await until('!document.querySelector("#headline") && !document.querySelector("#record-timestamp")');
      assert.equal(posts, 1);
      assert.equal(harness.store.get(id)?.manifest.registrationId, id);
    }, harness.base);
  } finally {
    await stop(harness);
  }
});

test("a local bundle detects edits, separates proof errors and clears results on tampering", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "ogproof-download-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const harness = await startServer();
  t.after(() => stop(harness));
  let requests = 0;
  harness.server.on("request", () => requests++);

  await withChromium(async (page) => {
    const { evaluate, call } = page;
    const until = (expression: string) => waitFor(() => evaluate(expression), expression);
    await call("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: directory });
    await pickFile(page, "#register-photo", photo);
    await until('!!document.querySelector("#registration-id")');
    const id = await evaluate('document.querySelector("#registration-id").textContent');
    assert.ok(typeof id === "string");
    await evaluate('document.querySelector("#download").click()');
    const path = join(directory, "ogproof-bundle-" + id.slice(0, 12) + ".json");
    await waitFor(async () => {
      try {
        await access(path);
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        return false;
      }
    }, "Bundle download did not finish");
    const bundle = JSON.parse(await readFile(path, "utf8"));
    assert.deepEqual(Object.keys(bundle), ["manifest"]);
    assert.equal(bundle.manifest.registrationId, id);
    assert.deepEqual(Object.keys(bundle.manifest).sort(), ["payload", "registrationId", "signature", "tiles"]);

    await evaluate('document.querySelector("#tab-verify").click()');
    await until('!document.querySelector("#screen-verify").hidden');
    await evaluate('document.querySelector("#source-bundle").click()');
    await until('document.querySelector("#verify-photo").disabled');
    await pickFile(page, "#verify-bundle", path);
    await until('!document.querySelector("#verify-photo").disabled');
    const edited = join(import.meta.dirname, "../../demos/photos/ia1.png");
    await pickFile(page, "#verify-photo", edited);
    await until('document.querySelector("#headline")?.textContent === "Differences detected"');
    assert.equal(await evaluate('document.querySelector("#record-id").textContent'), id);
    assert.equal(await evaluate('document.querySelector("#record-timestamp").dataset.state'), "unchecked");
    assert.ok(await evaluate('document.querySelectorAll("#regions .differs").length > 0'));

    const badProof = join(directory, "bad-proof.json");
    await writeFile(badProof, JSON.stringify({ ...bundle, timestampEvidence: { format: "opentimestamps", proof: "AAAA" } }));
    await pickFile(page, "#verify-bundle", badProof);
    await until('document.querySelector("#record-timestamp")?.dataset.state === "error"');
    await until('document.querySelector("#reference-box").open && document.querySelector("#record-details").open');
    assert.equal(await evaluate('document.querySelector("#headline").textContent'), "Differences detected");
    assert.equal(await evaluate('document.querySelector("#record-id").textContent'), id);

    const tampered = join(directory, "tampered.json");
    const signature = bundle.manifest.signature;
    bundle.manifest.signature = (signature.startsWith("A") ? "B" : "A") + signature.slice(1);
    await writeFile(tampered, JSON.stringify(bundle));
    await pickFile(page, "#verify-bundle", tampered);
    await until('document.querySelector("#bundle-status").dataset.state === "error"');
    assert.equal(await evaluate('document.querySelector("#verify-photo").disabled'), true);
    assert.equal(await evaluate('document.querySelectorAll("#headline, #record, #regions button").length'), 0);

    await pickFile(page, "#verify-bundle", path);
    await until('document.querySelector("#headline")?.textContent === "Differences detected"');
    assert.equal(await evaluate('document.querySelector("#record-timestamp").dataset.state'), "unchecked");
    assert.equal(requests, 0);
  }, harness.base);
});

test("a still WebP decodes in Chromium and an unreadable replacement clears the registration", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "ogproof-webp-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await withChromium(async (page) => {
    const { evaluate } = page;
    const webp = await evaluate(`(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 64;
      const context = canvas.getContext("2d");
      context.fillStyle = "#008080";
      context.fillRect(0, 0, 64, 64);
      return canvas.toDataURL("image/webp");
    })()`);
    assert.ok(typeof webp === "string" && webp.startsWith("data:image/webp;base64,"));
    const path = join(directory, "still.webp");
    await writeFile(path, Buffer.from(webp.slice(webp.indexOf(",") + 1), "base64"));
    await pickFile(page, "#register-photo", path);
    await waitFor(() => evaluate('!!document.querySelector("#registration-id")'), "WebP registration failed");
    const unreadable = join(directory, "broken.jpg");
    await writeFile(unreadable, Uint8Array.of(0xff, 0xd8, 0xff, 0xe0));
    await pickFile(page, "#register-photo", unreadable);
    await waitFor(() => evaluate('document.querySelector("#register-status").dataset.state === "error"'), "Missing error");
    assert.equal(await evaluate('document.querySelectorAll("#registration-id, #publish, #download").length'), 0);
    assert.equal(await evaluate('document.querySelector("#register-stage canvas").width'), 0);
  });
});

test("a HEIC is signed, published and verified as the same fingerprint in Chromium", async (t) => {
  const harness = await startServer();
  t.after(() => stop(harness));
  const heic = join(import.meta.dirname, "../fixtures/gradient.heic");
  await withChromium(async (page) => {
    const { evaluate } = page;
    const until = (expression: string) => waitFor(() => evaluate(expression), expression);
    await pickFile(page, "#register-photo", heic);
    await until('!!document.querySelector("#registration-id")');
    const id = await evaluate('document.querySelector("#registration-id").textContent');
    await evaluate('document.querySelector("#publish").click()');
    await until('!!document.querySelector("#receipt")');
    await evaluate('document.querySelector("#tab-verify").click()');
    await until('!document.querySelector("#screen-verify").hidden');
    await pickFile(page, "#verify-photo", heic);
    await until('document.querySelector("#headline")?.textContent === "Fingerprint matches"');
    assert.equal(await evaluate('document.querySelector("#record-id").textContent'), id);
    assert.equal(await evaluate('document.querySelector("#toggle-p3")'), null);
  }, harness.base);
});

test("a wider search needs a choice and the Display P3 check stays local and reversible", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "ogproof-color-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const harness = await startServer();
  t.after(() => stop(harness));

  const file = join(directory, "untagged.jpg");
  await writeFile(file, encodeJpeg(() => [200, 120, 80], 100));
  const image = { data: render(() => [213, 115, 70]), width: 512, height: 512, orientation: 1, orientationApplied: true } as const;
  const fingerprints = fingerprintImage({ image, profile: APP_PROFILE });
  assert.ok(fingerprints.ok);
  // Simulate a 21-bit global difference while keeping the known regional colors.
  const manifest = await createManifest({
    fingerprints: { ...fingerprints.value, globalHash: "00000000001fffff" },
    signer: SIGNER,
  });
  assert.ok(manifest.ok);
  assert.equal((await post(harness.base, JSON.stringify(manifest.value))).status, 201);
  let requests = 0;
  harness.server.on("request", () => requests++);

  await withChromium(async (page) => {
    const { evaluate } = page;
    const until = (expression: string) => waitFor(() => evaluate(expression), expression);
    await evaluate('document.querySelector("#tab-verify").click()');
    await until('!document.querySelector("#screen-verify").hidden');
    await pickFile(page, "#verify-photo", file);
    await until('!!document.querySelector("#expand-search")');
    await evaluate('document.querySelector("#expand-search").click()');
    await until('!!document.querySelector(".candidate")');
    assert.equal(await evaluate('document.querySelector("#headline")'), null);
    await evaluate('document.querySelector(".candidate").click()');
    await until('document.querySelectorAll("#regions .differs").length === 64');
    await evaluate('document.querySelector("#toggle-p3").click()');
    await until('document.querySelector("#headline")?.textContent === "Inconclusive"');
    assert.equal(await evaluate('document.querySelectorAll("#regions .differs").length'), 0);
    await evaluate('document.querySelector("#toggle-p3").click()');
    await until('document.querySelectorAll("#regions .differs").length === 64');
    assert.equal(requests, 2);
  }, harness.base);
});
