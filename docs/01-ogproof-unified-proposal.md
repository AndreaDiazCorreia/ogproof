# ogproof: Unified Hackathon Proposal

Working proposal · December 13, 2026

It combines Jota's decisions with `mvp-por-partes.md` (English version: `06-ogproof-mvp-component-deep-dive.md`), by Andrea Díaz. It is an implementation proposal; it does not yet establish any detector results.

## Product and experience

**You register a compact reference of your photos and, when a copy shows up, you can check in which areas we detect differences. The photo is processed on the device; the service keeps fingerprints and receipts.**

The product has a registration app for a single mobile platform, a search server and a verification website. The app processes new photos taken with the usual camera. The website shows boxes over the queried image; it does not offer a before/after view and does not require storing the original.

The downloadable manifest lets anyone check the reference without depending on the ogproof index. The key identifies the signer of the record; linking it to a person requires an additional identity relationship. Authorship of the photo or of a modification is not attributed automatically.

## Full walkthrough

1. The person turns on registration of new photos and grants the necessary permissions. The platform of the phone chosen for the demo is used; two apps are not developed.
2. They take a photo with their usual camera. The app detects the new file when the system allows it to run and puts it in a queue.
3. On the device, the global fingerprint and the descriptors of 64 regions are computed: structure and color.
4. A manifest is built with the processing parameters, the fingerprints, the Merkle root and the ML-DSA-44 signature. The private key stays on the device.
5. The server receives the manifest. Only after confirming receipt does the app show "Registered". The timestamp has a separate status.
6. Another person selects a copy on the website. The image is processed locally; the global fingerprint is sent to search.
7. The website gets candidates, verifies their manifests and compares the descriptors. A valid signature does not automatically make a candidate a correct visual match.
8. The result shows areas with detected differences, inconclusive regions where applicable, and the independent status of the record and its date.

The first integration uses manual selection of the photo. It is a step to debug the same engine and protocol before connecting the automatic input, which remains within the product's goal.

## Proposed technical decisions

| Component | Initial decision | What needs to be checked |
| --- | --- | --- |
| Processing | One shared module: orientation applied, color and transparency defined, reduction to 512 × 512 without cropping content | Same results, or differences within the expected tolerance, on the demo phone and browser |
| Search | 64-bit global dHash as a simple first implementation | Retrieval of the reference and rejection of different photos, including very similar photos of the same scene |
| Localization | 8 × 8 grid; dHash per region | Stability under recompression and ability to flag localized modifications |
| Color | Mean and spread of the color channels per region as the initial descriptor | Detect local color changes without flooding a recompressed copy with alerts |
| Comparison | Separate distances for structure and color; calibrated and versioned decision rule | False alerts per image, missed areas and search errors |
| Record | Manifest, Merkle and ML-DSA-44 signature on the client | Any alteration of the protected data must invalidate the record |
| Index | Simple storage and distance search | Return candidates; the website performs its own verification |
| Date | OpenTimestamps with pending, confirmed and error states | Test early submission and keep a confirmed example for the presentation |

Choosing dHash prioritizes a small first integration; it does not claim to be equivalent to PDQ nor that it is enough because there are few records. If search fails, replacing the global descriptor with PDQ is evaluated. If localization fails, pHash per region is evaluated. A single profile is chosen for the demo before registering the final references; no algorithm menu or compatibility layer for prototypes is built.

dHash describes luminance; that is why a color signal is explicitly kept. The [ImageHash](https://github.com/JohannesBuchner/imagehash#rationale) documentation distinguishes both types of information. The regional color descriptor proposed here is a decision to be evaluated, not an already validated solution.

The thresholds 10 and 12 and the distance ranges from the starting document are not fixed as facts. They are measured with our images. Nor is a distance interpreted as a probability of manipulation.

A flat area may have an unreliable dHash but still provide color information. That whole region is not discarded automatically: the comparator must consider which signals are usable, including the appearance of texture in a previously uniform area.

The initial scope is the same framing, with rescaling and recompression. Crops, mirroring, rotations and screenshots with margins are tested to understand their failures, but they are not part of the initial promise. Offset sweeping and ORB come after the main walkthrough: a shift does not solve all the scale changes that a crop introduces.

## Team split

| Owner | Own work | Deliverable for the rest |
| --- | --- | --- |
| Coder 1: vision and app | Fingerprint module, comparison, region coordinates, gallery integration, queue and registration states | Module reusable by the website, simple test runner and app on the demo phone |
| Coder 2: registry and verifier | Manifest, client-side signing, Merkle, server, search, timestamp and website | API, registration module for the app and screen that draws the regions returned by the comparator |
| Prompting and technical research | Test variants, execution, measurements, research on blockers and reproduction of failures | Reproducible cases and a report of what works and what fails |
| Marketing, research and photography | Use case, photos, actual location of the edits, clarity of the copy, script and rehearsal | Visual material, understandable walkthrough and demo with a recorded backup |

Coder 1 decides the processing and the visual rule together with whoever evaluates. Coder 2 decides the serialization and verification of the record. The two freeze the contract together. The evaluation person does not modify the engine without coordinating with its owner. The photographer and the evaluation person share the image set, with different responsibilities: one produces and documents the material; the other measures the results.

## Contract to agree on at the start

| Operation | Input | Output |
| --- | --- | --- |
| Compute fingerprints | Local image | Processing profile, global fingerprint and 64 descriptors with indices and quality signals |
| Create record | Fingerprints and local key | Signed manifest and stable identifier |
| Register | Signed manifest | Receipt confirmation and timestamp status |
| Search | Global fingerprint and compatible profile | List of candidates with distance |
| Verify manifest | Manifest file | Integrity and signature; date in a separate result |
| Compare | Query fingerprints and verified reference | Visual result and regions with normalized coordinates, distances and status |

Each Merkle leaf commits to the index, the structure descriptor, the color descriptor and the quality signals used. The signature also protects the root, the global fingerprint and the full profile needed to interpret that data. The date declared by the device, if included, is signed but remains a declaration.

A concrete canonical serialization is defined for the signed and timestamped bytes. The OpenTimestamps proof is stored separately from the immutable content it seals, to avoid a circular dependency. Resending the same record must not create duplicates. A retry reuses the record already built; it does not generate a new date or a new signature on each attempt.

The app keeps the initial record. If an already registered file changes, it does not silently replace its reference. The first processed version is the available reference; this does not guarantee that it corresponds to the moment of capture.

## Work order and integration

**First milestone: a small walkthrough everyone can run.** Choose the phone and browser, one photo, one modification and the contract. Coder 1 computes and compares fingerprints. Coder 2 prepares the interface with sample data, registration and search. Photography produces the cases. Evaluation builds the report. OpenTimestamps is tested early, without waiting for the product to be finished.

**Second milestone: real reference and real map.** Select a photo manually, compute its fingerprints, sign, register, search from a copy and draw the regions returned by the engine. Do not use preloaded boxes as the detector's result.

**Third milestone: measure and connect the automatic input.** Tune with the calibration set, freeze the profile and evaluate with separate photos. Connect the usual camera and the queue. Validate the same processing between app and web and check retries.

**Fourth milestone: finish the experience.** Download and import the manifest, check timestamp states, rehearse the copy and record a real run as backup. The imported manifest avoids depending on search; verifying a Bitcoin chain without having the necessary data is not promised.

## Tests that define whether the demo is ready

Use eight starting photos: four to calibrate and four to evaluate. All variants of a photo stay in the same group. For each one, prepare an exact copy, recompression, rescaling, a localized color change and a localized content modification. Add comparisons with other photos, especially similar scenes.

It is a small functional set for the demo, not sufficient evidence to claim a general accuracy rate.

The report includes:

- How many queries retrieve the correct reference and how many retrieve another one.
- How many images without content edits show at least one false alert.
- How many edits are localized and how many healthy areas are flagged along with them.
- Search failures, also counted as failures of the full walkthrough.
- Observed processing time and registration confirmation time on the demo phone.
- Result of modifying a fingerprint, a color descriptor or a manifest parameter: verification must reject it.
- Result of resending and of registering while offline: visible queue and no duplicates on retry.
- Query with a local manifest and search disconnected.

The benchmark we had been reading evaluates retrieval and localization separately and finds limitations in localization via block hashes. It is a reason to measure our detector, not evidence that this combination already works. [Study, section 5.5](https://arxiv.org/html/2610.04151v1#S5.SS5).

## Two-to-three-minute presentation

1. "I take a photo with my usual camera." Show the app going from pending to registered when it receives confirmation. Do not promise a background time that has not been observed.
2. Query a recompressed copy: show the real result and explain the tolerance to file changes.
3. Query a copy with a localized modification: box over the detected area. The original is not uploaded or reconstructed for the comparison.
4. Open the record detail: signing key, valid signature and date status. Show an earlier record with a confirmed timestamp and distinguish it from the newly created one.
5. If time allows, import the manifest with search disconnected and repeat the check.

The proposed presentation line is: "We register a fingerprint of your photos and help you flag differences when a copy shows up, without storing the original."

## Adjustments incorporated into the starting document

- The automatic registration app is added and the website is kept as the public verifier.
- Color is added; converting everything to grayscale would lose part of the requirement.
- "Not registered" becomes "We found no match"; a failed search does not prove the absence of a record.
- "Altered afterwards" becomes "Differences detected relative to the reference". The comparison alone does not determine the causal history or the moment of an edit.
- The visual result, the manifest integrity and the temporal status are separated. An ambiguous match or an inconclusive analysis is also considered.
- A valid signature does not rule out a false visual match. The index can return a valid but wrong reference, as well as omit results.
- The Merkle root does not replace the descriptors needed for comparison. A salt does not hide descriptors published alongside it; absolute visual privacy of the fingerprints is not promised.
- A common implementation of rescaling reduces differences between platforms, but decoding, orientation and color must also be checked.
- ML-DSA provides post-quantum resistance by the standard's design; it does not guarantee a twenty-year lifetime, nor that a web application cannot suffer key theft. [FIPS 204](https://csrc.nist.gov/pubs/fips/204/final).
- OpenTimestamps proves existence prior to a point in time, not authorship or capture on that date. The comparison can work while the timestamp is still pending. [OpenTimestamps](https://opentimestamps.org/#how-it-works).

The following extensions are specifically out of scope for this first demo: two mobile platforms, real identity verification, reconstruction of the original, before/after, video and documents, selective disclosure, ORB alignment and our own transparency log.
