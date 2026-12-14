# H1.3 — Image normalization core

Platform-independent implementation of the "Decode and normalize" steps 2–5 in
[the contract](contract.md). The engine does not implement step 1 (validating and
decoding encoded bytes); the [browser decoder](fingerprints.md#browser-decoder)
does.

## Demo

[h1-3-normalization.html](../demos/h1-3-normalization.html) runs this engine on a
chosen JPEG or PNG and opens directly from disk. The
[README](../README.md#try-the-normalization-demo) has the manual test steps and
launch commands. Its source is `src/web/demos/normalization-demo.ts`.

The demo decodes through `src/web/device/image-decoder.ts`, which uses
`createImageBitmap` (`imageOrientation: "from-image"`) and reads pixels from an
sRGB canvas, so it passes `orientationApplied: true`. The EXIF tag it shows is
read with `exifr` for information only. Canvas storage is premultiplied, so
colors of partially transparent pixels can lose precision, and color conversion
and EXIF handling are up to each browser. It demonstrates the engine and
certifies nothing across browsers.

## Usage

The entry point is `src/engine/index.ts`, imported as `#engine`. Shared types come
from `#contract`.

```ts
import type { ProcessingProfile } from "#contract";
import { normalizeImage, type DecodedImage } from "#engine";

function normalize(image: DecodedImage, profile: ProcessingProfile) {
  const result = normalizeImage({ image, profile });
  if (!result.ok) return result; // "unsupported_profile" or "invalid_image"
  const { width, height, rgb, luminance } = result.value; // 512 x 512
  return result;
}
```

The call is synchronous and does not modify the input. All grid sizes (4, 8, 16)
produce the same normalized bytes.

## Decoder adapter obligations

`DecodedImage` is the boundary between decoding code and the engine. The website
(in the browser) and the evaluation CLI (in Node) each need an adapter, which
must:

- decode the file and return `unsupported_image_format` for anything it cannot
  decode;
- convert embedded color profiles (for example Display P3) to sRGB;
- supply tightly packed, **unpremultiplied** 8-bit RGBA (remove row padding and
  reorder BGRA);
- report the EXIF `orientation` (1 when absent) and set `orientationApplied` to
  true if the decoder already rotated or mirrored the pixels;
- give `width` and `height` for the buffer as laid out.

The engine cannot detect a wrong color space, premultiplied alpha, or a wrong
`orientationApplied` flag. Some platform canvas and bitmap APIs premultiply alpha
internally and lose precision before pixels can be read, so check each decoder.

## Limits

Each side is at most 16,384 pixels and an image at most 2^26 pixels (about 67 MP,
256 MiB as RGBA). Larger images return `invalid_image`. An adapter must not
downscale them with platform resizing, which would change the descriptors. Within
these limits the integer resize sums stay in JavaScript's exact number range.
Arbitrarily larger limits would not, so any increase of the constants in
`area-average.ts` must recheck that bound.

## Design notes

- `areaAverage` uses integer overlap weights, so footprint sums are exact and
  halves round up. It takes 1 to 4 channels and is intended for reuse by the later
  9 x 8 hash reduction.
- The source is composited one row at a time, so no full-resolution copy is made.
- EXIF orientation is applied to the 512 x 512 result. Because the target is
  square, this yields the same bytes as orienting the source first.

## Not verified

Automated tests use synthetic RGBA fixtures; successful browser decoding has no
automated test. The CLI adapter, color conversion checks, a test set of real
image files, equivalence between decoders, and speed across browsers and devices
remain integration work.
