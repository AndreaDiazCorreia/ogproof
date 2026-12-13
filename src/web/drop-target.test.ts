import assert from "node:assert/strict";
import { test } from "node:test";
import { bindDrop } from "./drop-target.ts";

function drag(type: string, files: readonly string[], types = ["Files"]) {
  const event = new Event(type, { cancelable: true });
  const dataTransfer = { types, files, dropEffect: "" };
  return Object.assign(event, { dataTransfer });
}

function bound() {
  const zone = new EventTarget();
  const page = new EventTarget();
  const received: unknown[] = [];
  const highlights: boolean[] = [];
  bindDrop(zone, page, (file) => received.push(file), (active) => highlights.push(active));
  return { zone, page, received, highlights };
}

test("a dropped file reaches the zone once and is not opened by the browser", () => {
  const { zone, received, highlights } = bound();
  const over = drag("dragover", []);
  zone.dispatchEvent(over);
  assert.equal(over.defaultPrevented, true);
  const drop = drag("drop", ["first", "second"]);
  zone.dispatchEvent(drop);
  assert.equal(drop.defaultPrevented, true);
  assert.deepEqual(received, ["first"]);
  assert.deepEqual(highlights, [true, false]);
});

test("a file dropped outside the zone is refused rather than opened", () => {
  const { page, received } = bound();
  const over = drag("dragover", []);
  page.dispatchEvent(over);
  assert.equal(over.dataTransfer.dropEffect, "none");
  const drop = drag("drop", ["stray"]);
  page.dispatchEvent(drop);
  assert.equal(drop.defaultPrevented, true);
  assert.deepEqual(received, []);
});

test("dragged text and links are left to the browser", () => {
  const { zone, page, received, highlights } = bound();
  for (const target of [zone, page]) {
    const drop = drag("drop", [], ["text/plain"]);
    target.dispatchEvent(drop);
    assert.equal(drop.defaultPrevented, false);
  }
  assert.deepEqual(received, []);
  assert.deepEqual(highlights, []);
});

test("after cleanup neither the zone nor the page reacts", () => {
  const zone = new EventTarget();
  const page = new EventTarget();
  const received: unknown[] = [];
  const unbind = bindDrop(zone, page, (file) => received.push(file), () => {});
  unbind();
  const drop = drag("drop", ["file"]);
  zone.dispatchEvent(drop);
  const stray = drag("drop", ["file"]);
  page.dispatchEvent(stray);
  assert.deepEqual(received, []);
  assert.equal(drop.defaultPrevented, false);
  assert.equal(stray.defaultPrevented, false);
});
