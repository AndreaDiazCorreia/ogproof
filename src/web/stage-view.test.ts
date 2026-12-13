import assert from "node:assert/strict";
import { test } from "node:test";
import { describeEmptyStage } from "./stage-view.ts";

test("without a server the empty stage says so and asks for a bundle, not a search", () => {
  const view = describeEmptyStage("locked", "bundle", { canSearch: false });
  assert.equal(view.action, "bundle");
  assert.match(view.message, /cannot search an index/);
  for (const status of ["ready", "error"] as const) {
    const later = describeEmptyStage(status, "bundle", { canSearch: false });
    assert.doesNotMatch(`${later.title} ${later.message}`, /search|index/i);
  }
});

test("the search stage offers one action with a short privacy line", () => {
  const view = describeEmptyStage("search-ready", "search", { canSearch: true });
  assert.equal(view.action, "photo");
  assert.equal(view.message, "Your photo stays on this device.");
});

test("no action is offered while a photo is being read", () => {
  for (const status of ["working", "searching"] as const) {
    assert.equal(describeEmptyStage(status, "search", { canSearch: true }).action, null);
  }
});
