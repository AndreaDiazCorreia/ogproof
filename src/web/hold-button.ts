// A momentary control: active only while a pointer, Space or Enter is held on it.
// Every way of losing the press releases it, so it cannot stay active.

const HOLD_KEYS = [" ", "Enter"];

export function bindHold(
  control: EventTarget,
  /** The window: it can lose focus without the control hearing of a release. */
  page: EventTarget,
  hold: () => void,
  release: () => void,
): () => void {
  const listening = new AbortController();
  const options = { signal: listening.signal };
  control.addEventListener("pointerdown", (event) => {
    const { button, pointerId } = event as PointerEvent;
    if (button !== 0) return;
    // The release then reaches the control even if the pointer has left it.
    (control as Partial<Element>).setPointerCapture?.(pointerId);
    hold();
  }, options);
  for (const type of ["pointerup", "pointercancel", "lostpointercapture", "blur"]) {
    control.addEventListener(type, release, options);
  }
  control.addEventListener("keydown", (event) => {
    const { key, repeat } = event as KeyboardEvent;
    if (!HOLD_KEYS.includes(key)) return;
    event.preventDefault();
    if (!repeat) hold();
  }, options);
  control.addEventListener("keyup", (event) => {
    if (!HOLD_KEYS.includes((event as KeyboardEvent).key)) return;
    event.preventDefault();
    release();
  }, options);
  // A long press on touch screens would otherwise open a menu.
  control.addEventListener("contextmenu", (event) => event.preventDefault(), options);
  page.addEventListener("blur", release, options);
  return () => listening.abort();
}
