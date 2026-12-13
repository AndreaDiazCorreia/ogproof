import assert from "node:assert/strict";
import { test } from "node:test";
import { describeKey, describeKeyError, KEY_LOADING } from "./key-view.ts";

test("a saved key needs no warning and keeps its fingerprint in the details", () => {
  const view = describeKey({ mode: "persistent", fingerprint: "ab12" });
  assert.equal(view.title, "Signing key saved in this browser");
  assert.equal(view.warning, "");
  assert.match(view.note, /does not offer key export/);
  assert.equal(view.fingerprint, "ab12");
});

test("a session-only key warns that it is lost on reload", () => {
  const view = describeKey({ mode: "session", fingerprint: "ab12" });
  assert.equal(view.mode, "session");
  assert.match(view.warning, /lost when you close or reload/);
});

test("a key failure states the reason and how to retry", () => {
  const view = describeKeyError(new Error("Storage refused."));
  assert.equal(view.mode, "error");
  assert.equal(view.warning, "Storage refused. Choosing a photo tries again.");
  assert.equal(describeKeyError("odd").warning, "Unknown error. Choosing a photo tries again.");
});

test("the panel starts in a loading state without a fingerprint", () => {
  assert.equal(KEY_LOADING.mode, "loading");
  assert.equal(KEY_LOADING.fingerprint, "");
});
