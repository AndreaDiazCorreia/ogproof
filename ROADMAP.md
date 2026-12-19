# Roadmap

As of 2026-12-19. Estimates are planning figures and are revised when each phase ends.

## Where the project stands

ogproof started as a one-day hackathon MVP: a website and an index server that register a photo fingerprint and show which regions of a circulating copy differ from the registered reference. That MVP is complete, deployed and described in [README.md](README.md). Its contracts, formats and deployment stay as they are.

The current goal is a research question: can a publicly verifiable post-quantum signature be embedded in an image so that it survives normal redistribution, with no per-file registry? The background is in [docs/research/overview.md](docs/research/overview.md).

The first deliverable is a reproducible image experiment. A negative result, with the evidence that led to it, is a valid outcome.

## The test that decides

A verifier runs in a separate process, offline, with only the marked file, the expected public key and the public profile. It has no access to the original, to a per-file database or to anything the signer kept. Every phase is judged against this test.

The open problem is the bit budget. A uov-Is signature takes 768 of the 778 bits a 1024-bit watermark protects when 25 errors are corrected ([bit budget](docs/research/uov-signature.md#bit-budget-in-the-watermark)). Three ways of binding the signature to the content are compared:

| Variant | Travels with the signature | Accepts when | Fits in a single block |
| --- | --- | --- | --- |
| A, signed descriptor | A compact reference descriptor | The signature is valid and the distance is within a fixed threshold | No |
| B, reconstruction | Helper data and per-file parameters | The fingerprint is reconstructed exactly and the signature is valid | No |
| C, fixed quantization | Nothing per file | The binary representation is identical and the signature is valid | Yes |

Variants A and B therefore need the message split across image regions. The single block remains as the test of variant C.

## Phases

Phase numbers identify the work and do not set the order. One day is six effective hours of one person.

| Phase | Deliverable | Requires | Estimate |
| --- | --- | --- | ---: |
| 0 | Protocol, bit layouts, dataset manifest and success criteria | Nothing | 3–5 days |
| 1 | Native CLI and lossless PNG control | 0 | 4–7 days |
| 2 | Channel capacity and model parity | 0, independent of UOV | 5–9 days |
| 3 | Comparison of content representations | 0, and samples from 2 to close | 5–8 days |
| 4 | Embedded image signature, end to end | 1, 2 and 3 | 4–7 days |
| 5 | Independent image evaluation | 4 | 5–10 days |
| D | Detached signature for any file | Its format specification | 1–3 days |
| 10 | Local verifier in the browser | 4 for a prototype, 5 to publish results | 5–9 days |
| 11 | Reproducible package and report | 5, or a documented negative conclusion | 3–5 days |

Phases 0 to 5 add up to 26–46 days. The figure excludes waiting for approvals, bulk data acquisition, training and unattended compute.

### Order of execution

The most uncertain result is measured first.

1. Phase 0. Collecting licensed image sources runs in the background.
2. Channel measurement from phase 2, together with the check of which UOV implementation is actually linked. It needs only the PyTorch reference and test messages, and it is the result that can close the single-block hypothesis.
3. Decision between a single block and regions.
4. Phase 3 and the rest of phase 2.
5. The rest of phase 1, then phases 4 and 5.

Phase D does not depend on this order.

### Phase 0: protocol, data and limits

Gives two independent implementations the same definition of success before a code or a model is chosen.

- A minimal offline verification case that lists the allowed inputs and every file-specific datum.
- The message layout of variants A, B and C, as a single block and across regions: origin, size, order, padding and signature coverage of each field.
- A reproducible BCH table, a fixed transformation matrix (clean PNG, JPEG at three qualities, two scales, crops) and success criteria per transformation, agreed before evaluating.
- A manifest of 100 independent sources for development, with other sources reserved for confirmation.

Exit: pilot specification, bit table, data matrix and frozen criteria.

### Phase 1: native signature and lossless transport

Verifies a PNG from a separate run of a CLI while the MVP stays operational.

- A minimal Rust workspace with a core library and a CLI, isolated from the deployment.
- An ML-DSA-44 adapter checked against the TypeScript implementation in both directions.
- The linked OV-Is-pkc version identified and checked against official vectors.
- A least-significant-bit control: insert, save, reopen and verify, with rejections for a wrong key, a modified signature, a truncated file and a JPEG.

Exit: every clean PNG verifies with the right key and the controls are rejected. Without a validated UOV implementation the result is labelled as an ML-DSA control.

### Phase 2: channel measurement and model export

Finds how many useful bits are recovered per image, and at what cost.

- Chunky Seal insertion and extraction measured on local hardware: memory, latency and resolution.
- Known 1024-bit messages through the transformation matrix, with per-image error histograms and the share of blocks within each correction capacity.
- Candidate error-correction implementations compared on encoding, decoding, length 1023 and licence.
- The region pilot for variants A and B: net capacity, alignment cost, lost fragments and recovery after resizing or cropping.
- Export to ONNX and parity with the PyTorch reference, if the export is viable.

Exit: a table per channel, code and transformation with net payload, exact recovery and cost. A high per-bit accuracy without recovery of the whole message does not enable integration.

### Phase 3: content representation

Chooses a variant that identifies the content after the mark is inserted and that fits the measured payload.

- dHash, SSCD and DINOv2 extracted on originals, freshly marked images and transformed copies.
- Variants A, B and C evaluated on the same groups, with thresholds set on development data only.
- A search for crafted collisions against the candidate before it is frozen. A cheap attack discards it.

Exit: a comparative report and the exact configuration of one viable candidate. Stability without discrimination does not allow progress.

### Phase 4: image integration and independent verification

Shows that the image carries everything needed to confirm the match against an expected key.

- A versioned profile with a public test vector for every stage.
- Signing, serialization, message protection and insertion integrated; the final file is verified from disk before success is reported.
- Verification from a clean directory, offline, without originals, private keys, auxiliary files or earlier results.
- Negative cases: wrong keys, incomplete messages, unknown profile, unmarked files and other scenes.

Exit: a native demonstration without a server. A demonstration that depends on an external auxiliary file is classified separately.

### Phase 5: independent image evaluation

Determines under which conditions verification holds and which claims the data supports.

- Revision, weights, parameters and thresholds frozen before the reserved partition is opened.
- Results by transformation, with real captures and messaging transfers separated from simulations.
- Incorrect acceptance by family of negatives: no mark, another key, different content, labelled edits and crafted collisions.
- Quality (PSNR, SSIM, LPIPS), latency, memory and cost per device.
- The false-positive bound the sample supports. Signature forgery is a cryptographic assumption and is not estimated from samples; incorrect acceptance of content is empirical.

Exit: a reproducible report with denominators, limits and failures, and a decision to continue, narrow the admitted conditions, repeat with a new reserve or document a negative result.

### Phase D: detached signature

Offers exact per-file verification that does not depend on a neural watermark. It can start in TypeScript with the ML-DSA-44 implementation the MVP already uses.

- A `.sig` format with its own version, domain, algorithm and exact coverage of bytes.
- Local signing and verification with bounded reads for large files.

Exit: specification and demonstration. Losing the auxiliary file leaves the check without evidence.

### Phase 10: local verifier in the browser

Reproduces the CLI verdict with local resources and without uploading the photo.

- Only public verification compiled to WebAssembly, checked against the native vectors.
- Extractor and fingerprint prepared for ONNX Runtime Web, with download size, memory and start time measured.
- A CLI and browser comparison on common files.

Exit: a web demo for the verified profiles and devices, or a report of infeasibility. The file is never sent to a server as a fallback.

### Phase 11: reproduction and report

Lets another person reproduce the conclusion, negative results included, with the authorized materials: frozen versions and configurations, a small run repeated from a clean environment, and a minimal demo per admitted profile.

## Backlog

No dates until the image evaluation of phase 5 decides whether to continue.

| Phase | Subject | First test |
| --- | --- | --- |
| 6 | Video by segments | FFmpeg and Video Seal v1, with a temporal format for order, synchronization and missing fragments |
| 7 | Audio by segments | WavMark and AudioSeal, measuring unique payload per second after synchronization |
| 8 | PDF and visual documents | The image profile on rendered pages; page, page sequence and document bytes kept apart |
| 9 | Text | Unicode whitespace with Innamark, measured per editor and conversion |

## Decisions and their evidence

| Decision | Evidence that settles it | If the result is insufficient |
| --- | --- | --- |
| Single block or regions | Bit table, channel measurement and region pilot | Close the embedded-signature hypothesis for these models |
| Does the protocol fit without a per-file registry | Message layouts and measured payload | Close the variant that does not fit; classify apart one that needs an external auxiliary file |
| Does the representation resist a targeted attack | Crafted-collision search | Discard the candidate or limit the claim to non-adversarial content |
| Is the candidate UOV implementation usable | Official vectors and cross-verification | Keep the ML-DSA control and continue the channel measurements |
| Should the models run from Rust | ONNX export and parity | Keep the PyTorch route through files |
| Can robustness be claimed for images | Offline verification and independent evaluation | Narrow the conditions or document negative results |
| Is the web demo viable | WebAssembly build and CLI parity | Keep native verification and publish only the demonstrated web profiles |

## Working rules

- New dependencies need team approval before any manifest or lock file changes, as described in [CONTRIBUTING.md](CONTRIBUTING.md).
- Each run records revision, configuration, dataset, model and device. Personal data, keys and large artifacts stay out of Git and CI.
- Research code stays isolated from the deployed website, and the MVP keeps passing its tests.
