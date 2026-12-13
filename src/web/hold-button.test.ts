import assert from "node:assert/strict";
import { test } from "node:test";
import { bindHold } from "./hold-button.ts";

const event = (type: string, detail: object = {}) =>
  Object.assign(new Event(type, { cancelable: true }), detail);

function bound() {
  const control = new EventTarget();
  const page = new EventTarget();
  const state = { held: false, holds: 0 };
  bindHold(
    control,
    page,
    () => {
      state.held = true;
      state.holds++;
    },
    () => (state.held = false),
  );
  return { control, page, state };
}

const press = () => event("pointerdown", { button: 0, pointerId: 1 });

test("the primary pointer holds until any kind of release", () => {
  for (const end of ["pointerup", "pointercancel", "lostpointercapture", "blur"]) {
    const { control, state } = bound();
    control.dispatchEvent(press());
    assert.equal(state.held, true);
    control.dispatchEvent(event(end));
    assert.equal(state.held, false, end);
  }
  const { control, state } = bound();
  control.dispatchEvent(event("pointerdown", { button: 2, pointerId: 1 }));
  assert.equal(state.holds, 0);
});

test("Space and Enter hold while pressed, once despite key repeat", () => {
  for (const key of [" ", "Enter"]) {
    const { control, state } = bound();
    const down = event("keydown", { key, repeat: false });
    control.dispatchEvent(down);
    control.dispatchEvent(event("keydown", { key, repeat: true }));
    assert.equal(down.defaultPrevented, true);
    assert.deepEqual(state, { held: true, holds: 1 });
    control.dispatchEvent(event("keyup", { key }));
    assert.equal(state.held, false);
  }
  const { control, state } = bound();
  const tab = event("keydown", { key: "Tab", repeat: false });
  control.dispatchEvent(tab);
  assert.equal(tab.defaultPrevented, false);
  assert.equal(state.holds, 0);
});

test("the window losing focus releases the hold", () => {
  const { control, page, state } = bound();
  control.dispatchEvent(press());
  page.dispatchEvent(event("blur"));
  assert.equal(state.held, false);
});

test("after cleanup the control no longer holds", () => {
  const control = new EventTarget();
  let holds = 0;
  const unbind = bindHold(control, new EventTarget(), () => holds++, () => {});
  unbind();
  control.dispatchEvent(event("pointerdown", { button: 0, pointerId: 1 }));
  control.dispatchEvent(event("keydown", { key: " ", repeat: false }));
  assert.equal(holds, 0);
});
