# H1.4 - Fingerprints

Implements the "Hashes, tiles, and color" section of [the contract](contract.md)
on top of [normalization](normalization.md).

## Demo

[h1-4-fingerprints.html](../demos/h1-4-fingerprints.html) computes fingerprints of
a chosen JPEG or PNG and opens directly from disk. The
[README](../README.md#try-the-fingerprint-demo) has the manual test steps. Its
source is `src/web/demos/fingerprint-demo.ts`.

## Engine

The engine is pure and deterministic and uses no DOM or Node APIs. All functions
are exported from `#engine` and return `Result`.

| Function | Input | Output value |
| --- | --- | --- |
| `fingerprintImage` | `{ image: DecodedImage, profile }` | `FingerprintSet` |
| `fingerprintNormalizedImage` | `{ image: NormalizedImage, profile }` | `FingerprintSet` |
| `dHash64` | single-channel `Raster` | 16 lowercase hex characters |
| `createProfile` | grid size 4, 8 or 16 | the supported `ProcessingProfile` |

`fingerprintNormalizedImage` checks only the shape of its input. It does not
verify that `luminance` was derived from `rgb`, so pass it the output of
`normalizeImage`.

## Browser decoder

`src/web/device/image-decoder.ts` implements the contract's `computeFingerprint` on
encoded bytes. It accepts JPEG and PNG by signature and ignores the media type
hint.

| Condition | Error code |
| --- | --- |
| Profile not supported | `unsupported_profile` |
| Missing or empty bytes, decoding or pixel reading failure, image over the size limits | `invalid_image` |
| Not JPEG or PNG, or the browser lacks the required decoding APIs | `unsupported_image_format` |

It decodes with `createImageBitmap` (`imageOrientation: "from-image"`) and reads
pixels from an sRGB canvas, so fingerprints of the same file are not guaranteed to
be identical across browsers, browser versions or devices. Known sources of
difference:

- JPEG decoding (inverse transform and chroma upsampling) varies by decoder.
- Conversion of embedded color profiles to sRGB is up to the browser.
- Canvas storage is premultiplied, so partially transparent pixels can lose
  precision.
- EXIF orientation is applied by the browser, and support can differ by format,
  notably for PNG.

A Node adapter for the evaluation CLI does not exist yet.

## Not verified

Successful browser decoding and the demo UI have no automated tests. No real
image files, cross-browser equivalence, robustness to recompression or resizing,
or detection quality have been measured. No thresholds are calibrated.
