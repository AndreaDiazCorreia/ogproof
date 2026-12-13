# H3.1: demo calibration

The app applies comparison policy **version 2**. It was chosen on a small calibration set for this demo. It is not a general accuracy claim or a certification.

| Setting | Version 1 | Version 2 |
| --- | --- | --- |
| Region structure distance, differs above | 10 | **20** |
| Region mean color delta, differs above | 12 | **4** |
| Region standard deviation color delta, differs above | 12 | **4** |
| Flat variance (structure unassessed at or below) | 25 | 25 |
| Policy `globalMaxHamming` | 12 | 12 |
| Index search cutoff, separate from the policy | 16 | 16 |

The profile and fingerprint algorithms are unchanged: grid 8 x 8, 64 regions.

**No new registration is needed.** The policy is the verifier's configuration, not part of a manifest. References registered under version 1, whose manifests contain that signed policy, still verify unchanged and are compared under version 2.

## Data

- 4 source photos and 26 queries of them: 12 unedited (exact copy, recompression, rescaling), 8 localized edits with one annotated box each, and 6 AI edits without boxes.
- WhatsApp recompression was simulated. No queries of unrelated photos. All data was used to choose the thresholds: **there is no held-out evaluation.**
- The photos are not in the repository. Ari's initial dataset and reports were added in PR #25 at the repository root. Those reports and root `policy.json` describe the earlier H2.5 run, not this version 2 policy; use the evaluation configuration below to reproduce these results.

## Results

A region counts as edited when a box overlaps it at all. Node is `npm run eval` (jpeg-js and pngjs decoding); browser is headless Chromium 154 on Linux decoding the same 30 files with the same engine.

| Measure, color delta 4 | Node, structure 10 | **Node, structure 20** | Browser, structure 10 | **Browser, structure 20** |
| --- | --- | --- | --- | --- |
| Retrieval correct | 26/26 | **26/26** | 26/26 | **26/26** |
| Edited regions hit | 38/49 | **38/49** | 38/49 | **38/49** |
| Healthy regions flagged in annotated copies | 0/463 | **0/463** | 0 | **0** |
| Regions flagged in unedited copies | 11/768 | **0/768** | 10/768 | **0/768** |
| Unedited copies with a flagged region | 2/12 | **0/12** | 3/12 | **0/12** |
| Unedited copies inconclusive, none flagged | 7/12 | **9/12** | 6/12 | **9/12** |

The 768 regions come from 12 copies of 4 photos. They are not 768 independent images, and zero observed flags does not establish a general false-alert rate.

### Choices

- **Color 4 over 12:** edited-region hits rise from 22/49 to 38/49. The largest color delta in an unedited copy is 2.
- **Color 4 over 3:** in Node, 3 hits one more region (39/49), which the box covers by about 3%. In the browser both hit 38/49. Neither flags an unedited region, so 4 keeps one more level of margin.
- **Structure 20 over 10:** the largest reliable structure distance in an unedited copy is 19 in Node and 13 in the browser. At 10 those copies are flagged; at 20 none are. The 19 leaves only one bit of margin in Node.

## What this costs

- A structural edit at distance 11 to 20 is no longer flagged by structure. Without a color change above 4 it is missed. In the annotated set every hit at structure 20 also exceeds the color threshold, so the set cannot show how often structure alone would matter.
- Color 4 is sensitive to global processing. The six AI edits without boxes have 52 to 64 of 64 regions flagged in Node, so the map may not localize anything. Some show visible background saturation and contrast changes along with added objects. With no annotation, the flags are neither confirmed nor false, and they are not AI detection. A filter or a pipeline that shifts color may do the same to a copy with no local edit.
- Flat regions stay unassessed. The website reports "Fingerprint matches" when every descriptor equals the reference; the CLI and the contract status stay inconclusive for the same copy if it has flat regions. A clean copy that is not an exact descriptor match can read as inconclusive.
- Node and browser decoding differ: structure noise, false flags and the largest global distance (11 in Node, 12 in the browser) are not identical. Other browsers and devices were not measured.

## Pending

Held-out evaluation with separate photos (H3.2), real WhatsApp copies, unrelated and similar-scene queries, and other browsers and phones.

## Reproduce

[h3-1-eval-policy.json](h3-1-eval-policy.json) is the app policy with one difference: `globalMaxHamming` is **16** instead of 12, because the CLI uses that field as its search cutoff and the app searches up to 16 independently.

Extract the calibration archive outside the repository. It holds `dataset.json` with image paths relative to itself (`originals/`, `variants/`). Then, from the repository root:

```sh
npm run eval -- --dataset /path/to/archive/dataset.json --policy docs/h3-1-eval-policy.json --out /path/outside/the/repository
```

Expected under `splits.calibration` in `report.json`: retrieval 26 correct; localization 38 hit, 11 missed, 0 false flags of 463 healthy regions; false alerts 0 with alert, 9 inconclusive only, 3 clean.

| File | SHA-256 |
| --- | --- |
| `dataset.json` | `955eee3d01c9e06163f629b09916a8b3f29c750f9e058acc14533a5d09130f5c` |

The report records the hashes of the policy and of every image. The measurements used commit `f6f465c`, Node 24.24.0, jpeg-js 0.4.4, pngjs 7.0.0 and exifr 7.1.3.

## Try it in the website

Open [demos/h2-3-register.html](../demos/h2-3-register.html), register an original and download its bundle. On **Check**, import that bundle and choose a copy. A bundle registered under version 1 imports too and is compared under version 2.
