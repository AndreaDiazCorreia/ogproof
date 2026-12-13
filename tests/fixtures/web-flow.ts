import type { DecodedImage } from "#engine";
import type { PickedFile } from "../../src/web/flows/register-flow.ts";

export const image: DecodedImage = {
  data: new Uint8Array(4),
  width: 1,
  height: 1,
  orientation: 1,
  orientationApplied: true,
};

export function photo(value: number): PickedFile {
  const bytes = Uint8Array.of(value);
  return { name: `private-name-${value}.jpg`, size: 1, arrayBuffer: async () => bytes.buffer };
}

export function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

export const respond = (value: unknown, status = 200) =>
  new Response(JSON.stringify({ ok: true, value }), { status });

export const offline = () => Promise.reject(new TypeError("fetch failed"));
