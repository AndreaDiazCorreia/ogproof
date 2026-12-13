# Offline evaluation (H1.6)

A Node 24 command line runner in `src/cli/`. It fingerprints local reference and
query photos with the same engine as the website, searches all references by global
Hamming distance, compares each query with the selected reference, and writes
reports. Nothing is uploaded. No signature, manifest, Merkle root or timestamp is
checked: the comparison is the engine's visual-only comparator.

## Run

```sh
npm run eval -- --dataset path/to/dataset.json --policy path/to/policy.json --out path/to/results
```

All three arguments are required. Paths on the command line are resolved from the
current directory (the repository root under `npm run`); image paths are resolved
from the dataset file's directory.

| Exit code | Meaning |
| --- | --- |
| 0 | Report written, every case processed |
| 1 | No report: invalid arguments, dataset, policy or split leakage, or a write failure |
| 2 | Report written, but at least one image could not be processed |

The output directory receives `report.json`, `regions.csv` and `report.html`,
replacing earlier files of those names. After an exit code of 1, any files left
there belong to an earlier run.

### Smoke test

```sh
npm run eval:smoke                      # writes dist/eval-smoke/
npm run eval:smoke -- --out some/dir
```

It generates synthetic patterns, a dataset and a policy, then runs the evaluation.
Open `<dir>/results/report.html`. The set includes an exact copy, a JPEG
recompression, local color edits, an unrelated pattern, a withheld edit label and
two flat references that tie, so one expected `ambiguous` result is normal. `npm run
build` empties `dist/`.

**The smoke set and its policy values only show that the pipeline runs. They are not
calibration data, recommended thresholds or scientific validation.**

## Policy file

A complete `ComparisonPolicy` (see [contract.md](contract.md), section 3). There are
no defaults.

```json
{
  "id": "ogproof-comparison",
  "version": 1,
  "decisionRule": "structure-or-color-v1",
  "globalMaxHamming": 10,
  "structureMaxHamming": 12,
  "meanColorMaxDelta": 12,
  "stdColorMaxDelta": 12,
  "flatVarianceThreshold": 4
}
```

## Dataset file

```json
{
  "schema": "ogproof-eval-dataset",
  "version": 1,
  "gridSize": 8,
  "description": "optional",
  "references": [
    { "id": "ref-1", "path": "originals/1.jpg", "sourceId": "photo-1", "split": "calibration" }
  ],
  "queries": [
    {
      "id": "q-1",
      "path": "variants/1-logo.jpg",
      "sourceId": "photo-1",
      "split": "calibration",
      "expectedReferenceId": "ref-1",
      "variant": "added logo",
      "edit": { "status": "edited", "boxes": [{ "x": 0.5, "y": 0.25, "width": 0.25, "height": 0.125 }] }
    },
    { "id": "q-2", "path": "others/street.jpg", "sourceId": "photo-9", "split": "calibration", "expectedReferenceId": null }
  ]
}
```

- `gridSize`: 4, 8 or 16, applied to every image.
- `sourceId`: the group of an original and all its variants. A query shares it with
  its expected reference.
- `expectedReferenceId`: a reference id; `null` for an unrelated photo; omitted when
  unknown. Omitted truth is excluded from all rates.
- `edit` (only with an expected reference): `{"status":"unedited"}`,
  `{"status":"edited","boxes":[...]}`, `{"status":"edited"}` when the location is
  unknown, or `{"status":"unknown"}`. Omitted means unknown, never unedited.
  Recompression and resizing alone count as unedited.
- Boxes are normalized to [0, 1] on the **EXIF-oriented query** as displayed: `x` and
  `width` as fractions of its width, `y` and `height` of its height. A region counts
  as edited when any box overlaps it with positive area, so draw boxes tightly. The
  same annotation works for every grid size.

Unexpected fields are rejected, so a misspelled label cannot silently become
"unknown". Limits: 1000 references, 5000 queries, 8 MiB per JSON file.

### Splits and leakage

Each entry belongs to `calibration` or `evaluation`. The run is refused if a
`sourceId`, or byte-identical image files, appear in both. Recompressed or renamed
copies under different `sourceId` values cannot be detected: group them correctly.
Metrics are reported per split only.

The search index holds all references of both splits, so a query of one split can
retrieve or tie with a reference of the other. Adding references can therefore
change results.

## Retrieval and metrics

Candidates are eligible at `globalDistance <= globalMaxHamming`. The selected
reference is the nearest one; ties are broken by reference id so runs are
repeatable, and are reported as `ambiguous`, never as success, even when the
expected reference is among them.

| Truth | Outcomes |
| --- | --- |
| Expected reference | `correct`, `wrong`, `missing`, `ambiguous`, `error` |
| Unrelated (`null`) | `rejected`, `false_match`, `ambiguous`, `error` |
| Unknown | `unlabeled`, `error` |

A query whose expected reference failed to load is an `error`. If any reference
failed, the report is marked `incompleteIndex`, because other searches did not cover
it either.

- **False alerts:** unedited queries. The denominator is those retrieved `correct`;
  each has a difference, is inconclusive without a difference, or is clean. Other
  outcomes are counted as end-to-end retrieval failures.
- **Localization:** edited queries with boxes and a `correct` retrieval. Edited
  regions are hit, missed or inconclusive; the remaining regions of those images are
  false flag, healthy clear or healthy inconclusive. "Images with at least one hit"
  is a weak measure; read it with the region counts.
- A comparison is still shown for `wrong`, `ambiguous`, `false_match` and
  `unlabeled` retrievals, but it enters no visual metric.

An empty denominator is shown as `n/a`, never as zero or perfect performance. A
small dataset gives diagnostic results, not a general accuracy rate.

## Outputs

- `report.json`: metrics per split, every reference and query with candidate
  distances, ties, regions, errors, timings and provenance (profile, policy, input
  file hashes, image hashes, decoder and runtime versions).
- `regions.csv`: one row per compared region, or one row with empty region columns
  for a query without a comparison. Text beginning like a spreadsheet formula is
  prefixed with `'`.
- `report.html`: a static page without scripts, images or network requests. It shows
  region status maps, not the photos.

Reports contain the ids, dataset-relative paths, hashes and descriptors of the
photos. Review them before sharing.

Timings are wall-clock milliseconds measured in this run: decode (file read,
decoding, EXIF, image hash), fingerprint, search and compare. Registration time is
not measured.

## Relation to the H1.12 manual summary

The team's manual summary (H1.12) covers the whole walkthrough. This runner can fill
only part of it; the field names below are under `splits.<split>` in `report.json`.

| Manual summary item | Source in this runner |
| --- | --- |
| Correct, wrong, missing retrieval | `retrieval.correct`, `.wrong`, `.missing`. `ambiguous` and `error` are separate here and are not correct retrievals |
| False alerts on clean images | `falseAlerts.withAlert` of `falseAlerts.evaluated`; `retrievalFailures` are separate |
| Edits localized | `localization.imagesWithHit` of `.evaluated` (at least one region hit); region detail in `.hit`, `.missed`, `.editedInconclusive` |
| Healthy regions falsely flagged | `localization.falseFlag` of `.healthyRegions`, edited images only; regions of clean images are in `regions.csv` |
| Processing times | Per-case `timing`: Node on the machine running the evaluation, not the demo phone or browser |
| Full-walkthrough result | Not produced. Only its retrieval and comparison steps are covered |

Outside this offline runner, to be checked and recorded by hand: registration
confirmation and its time on the phone, cryptographic tamper checks (fingerprint,
color descriptor, manifest parameter), offline queueing and retries without
duplicates, and verification from a local manifest with search disconnected.

## Decoder and its limits

| Input | Supported |
| --- | --- |
| JPEG (`jpeg-js`) | 8-bit baseline, extended or progressive Huffman; grayscale or YCbCr |
| PNG (`pngjs`) | Bit depth 1 to 8, all color types, transparency; non-interlaced |

Rejected: other formats (including HEIC, WebP and GIF), CMYK and RGB-coded JPEG,
arithmetic or lossless JPEG, 16-bit, interlaced or animated PNG, files over 32 MiB,
and images over 16384 pixels per side or 2^26 pixels. The JPEG decoder is capped at
1024 MB, so some very large files within the pixel limit are still rejected.

The format is detected from the bytes. EXIF orientation (JPEG, and the PNG `eXIf`
chunk) is read with `exifr` and applied once by the engine. An unreadable or invalid
value is reported as a warning and treated as 1.

- **No color conversion.** The profile requires sRGB samples (`srgb-u8`), so input
  that would need color management fails with `unsupported_image_format`:

  | Metadata | Result |
  | --- | --- |
  | JPEG ICC profile, including an sRGB one | Rejected |
  | PNG `iCCP` or `cICP` | Rejected |
  | PNG `gAMA` or `cHRM` without an `sRGB` chunk | Rejected |
  | PNG `sRGB` chunk, with or without `gAMA` and `cHRM` | Accepted; raw samples used |
  | EXIF Adobe RGB (`ColorSpace` 2 or interoperability index `R03`) | Rejected |
  | No color metadata | Accepted and **assumed** to be sRGB |

  Other declarations, such as EXIF "uncalibrated" without a profile, count as
  untagged. The assumption cannot be checked from the file.
- **Practical cost.** Many phone photos (Display P3 and sRGB alike) and editor
  exports embed a profile and will be rejected, as will some PNG screenshots. Prepare
  evaluation images by converting them to sRGB and saving without a profile. Only
  removing the tag, without converting, gives wrong colors. A converted file is a new
  encoding, so results describe it, not the camera original.
- **Not identical to browsers.** JPEG chroma upsampling and rounding differ between
  decoders. Fingerprints and distances are not guaranteed to match the website, so
  thresholds chosen here must be checked in the demo browser.
- Corruption detection is limited. Truncated files and bad PNG checksums are
  rejected, but damaged JPEG data can decode to wrong pixels without an error.

### Initial decoder comparison

A coordinator check on 2026-12-13 compared grid-8 fingerprints from the smoke
inputs in Node 24.24.0 and Headless Chromium 154 on Linux:

| Input | Full fingerprint equal | Global Hamming | Differing tiles |
| --- | --- | --- | --- |
| `alpha.png` | Yes | 0 | 0/64 |
| `beta-recompressed.jpg` | No | 0 | 54/64 |

The JPEG differences were RGB means, with maximum channel delta 1; its regional
hashes, standard deviations and luminance variances matched. This two-file check
is not certification across browsers or devices. Real-photo thresholds still need
validation in the intended demo browser.

### Fingerprint parity between the website and the CLI (H3.5)

`node scripts/fingerprint-parity.ts` fingerprints the same files with the website
decoder (`createImageBitmap` and canvas in headless Chromium) and with the CLI
decoder (`jpeg-js`, `pngjs`). Each side is signed and verified as a reference and
the other is compared against it with `inspectRegions`, as the Verify screen does,
in both directions. The files
are the four reference photos in `demos/photos/`, plus two generated from them: the
original stored on its side with EXIF orientation 6, and `ia1.png` with an alpha
ramp over its left half and a fully transparent top band.

Run on 2026-12-13 with Node 26.15.0 and Chromium 159 on Linux, grid 8x8. Region
counts are "difference detected / inconclusive" out of 64 and were the same in
both directions.

"Reliable" regions are those whose luminance variance is above the flat threshold
on both sides; only their structure distance counts.

| File | Identical | Global bits | Max region bits | Max reliable region bits | Max mean / std delta | Policy v1 | Policy v2 (H3.1 draft) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `original1.jpg` | No | 1 | 14 | 11 | 1 / 1 | **1** / 12 | 0 / 12 |
| `original1-compressed.jpg` | No | 1 | 14 | 10 | 1 / 1 | 0 / 12 | 0 / 12 |
| `ia1.png` | Yes | 0 | 0 | 0 | 0 / 0 | 0 / 12 | 0 / 12 |
| `ia1-compressed.jpg` | No | 0 | 9 | 9 | 1 / 1 | 0 / 12 | 0 / 12 |
| `original1-exif6.jpg` (generated) | No | 1 | 11 | 9 | 1 / 1 | 0 / 12 | 0 / 12 |
| `ia1-alpha.png` (generated) | Yes | 0 | 0 | 0 | 0 / 0 | 0 / 15 | 0 / 15 |

- PNG input, transparent or not, gives identical fingerprints.
- JPEG input never does. The decoders round and upsample chroma differently, which
  moves color means by at most 1 and flips up to 14 of 64 bits in a regional hash.
  The EXIF-rotated file is oriented the same way by both.
- The 14-bit maxima are in flat regions, whose structure the engine ignores. What
  decides the result is the reliable maximum: under policy v1 (structure limit 10
  bits) one reliable region of `original1.jpg` differs by 11 bits, a false alert for
  the same file decoded twice, while `original1-compressed.jpg` stays at 10. Policy
  v2 (structure limit 20 bits, color limit 4) has margin for these decoder
  differences: 0 regions with differences for every file.
  The inconclusive regions are flat areas and appear for identical fingerprints too.
- This covers one desktop Chromium against Node. Other browsers, in particular
  Safari on iOS, use other JPEG decoders and were not measured here.

Cross-device check, pending: `--export dir` writes the six files. Copy them to the
phone, register and publish each one from the phone's browser on the public
instance, then verify each file from the demo computer. The expected result is 0
regions with differences for every file under the frozen policy, so this runs after
H3.1 is deployed.

The PNG sRGB precedence used by the adapter follows the
[W3C PNG specification](https://www.w3.org/TR/png/#11sRGB).
