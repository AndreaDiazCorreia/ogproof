# ogproof: Hackathon Proposal

Written for the SHIP BA hackathon (2026-12-13). Kept as a historical record; the code and [README.md](../../README.md) describe the product as built.

This file is the reference design. Where it disagrees with [technical-design.md](technical-design.md), this file prevails. It merges the unified proposal (authoritative), the project overview and the MVP summary; where the overview or the summary contradicted the unified proposal, the contradiction was dropped. The unified proposal combined Jota's decisions with Andrea Díaz's component deep dive (now part of technical-design.md). It is an implementation proposal and does not establish any detector results. One later change is recorded in [AGENTS.md](../../AGENTS.md): the website replaces the mobile registration app described here.

## Problem

Image generators can edit a real photo in seconds in ways the naked eye cannot detect: a person added, a sign changed, a document altered. Altered images circulate every week, for example the fake International Criminal Court arrest warrant that went viral in the Philippines in December 2026. The most painful case is photos of people modified without their consent.

Two kinds of tools exist, and both leave gaps.

**Content Credentials (C2PA).** The industry standard. Cameras (Nikon Z9, Sony Alpha, Google Pixel) and tools such as Photoshop sign the image and store the signature inside the file's metadata.

- Platforms strip it. WhatsApp, Instagram, X, TikTok, a screenshot or a simple resize remove the metadata when recompressing, exactly where fakes circulate.
- It does not say what changed, only whether the image was altered.
- It signs with ECDSA or RSA certificates. In December 2026 the NSA called for migration to post-quantum cryptography, and Google will stop trusting certificate authorities with P-256 keys starting March 15, 2027. A photo used as evidence has to remain verifiable for decades.

**AI detectors (SynthID and similar).** Google updated its SynthID Detector on December 10, 2026. These detectors recognize AI-generated images that carry a watermark, but not a targeted edit on a real photo, which is the most believable kind of manipulation. They answer with probabilities, not proof.

There is no practical way for a person to protect their own photos and show, in a way anyone can verify, that a circulating version differs from the original and where.

## Product

A person registers a compact reference of their photos and, when a copy shows up, can check in which areas differences are detected. The photo is processed on the device; the service keeps fingerprints and receipts.

The product has a registration app for a single mobile platform, a search server and a verification website. The app processes new photos taken with the usual camera. The website shows boxes over the queried image; it offers no before/after view and does not require storing the original.

The proof lives outside the image file. Registering a photo produces a self-verifiable manifest, and the server is only an index for searching, with no authority: if it forges a record, the signature or the timestamp does not verify. It can still omit results or return a valid but wrong reference (see [Rules](#rules)). The downloadable manifest lets anyone check the reference without the ogproof index. The key identifies the signer of the record; linking it to a person requires an additional identity relationship. Authorship of the photo or of a modification is not attributed automatically.

| | C2PA | AI detectors | ogproof |
| --- | --- | --- | --- |
| Survives WhatsApp and Instagram | No, metadata is stripped | Yes, if there is a watermark | Yes, the proof is outside the file |
| Shows which part changed | No | No | Yes, by regions |
| Detects edits on real photos | Only if the credential is kept | No | Yes |
| Type of answer | Cryptographic proof | Probability | Cryptographic proof |
| Resistant to quantum computers | No (ECDSA or RSA) | Not applicable | Yes (ML-DSA) |

Main use case: "Protect your photos before you post them." A person registers the photos they already have before posting them. If someone later downloads one, edits it with AI and spreads it, anyone (the owner, a journalist, a platform) can check the circulating version against the reference, see which areas show differences, and see that the reference existed before.

## Walkthrough

1. The person turns on registration of new photos and grants the necessary permissions. Only the demo phone's platform is built; there are not two apps.
2. They take a photo with their usual camera. The app detects the new file when the system allows it to run and queues it.
3. On the device, the image is normalized to 512 × 512 and the global fingerprint and the descriptors of 64 regions (8 × 8 grid, structure and color) are computed.
4. A manifest is built with the processing parameters, the fingerprints, the Merkle root (SHA-256 with RFC 6962 prefixes) and the ML-DSA-44 signature (`@noble/post-quantum`). The key is generated on first use; the private key stays on the device.
5. The server receives the manifest. Only after confirming receipt does the app show "Registered". The timestamp has a separate status: the manifest hash is anchored in Bitcoin with OpenTimestamps (free, no wallet; "pending" instantly, confirmed within one to several hours). The user downloads a backup copy of the manifest.
6. Another person selects a copy on the website. The image is processed locally; only the global fingerprint is sent to search. A local manifest can be imported instead, without the index.
7. The website gets candidates and runs three checks independent of the index: ML-DSA signature, recomputed Merkle root and OpenTimestamps proof. It then compares the descriptors. A valid signature does not make a candidate a correct visual match.
8. The result shows areas with detected differences, inconclusive regions where applicable, and the independent status of the record and its date.

The first integration uses manual selection of the photo, to debug the same engine and protocol before connecting the automatic input, which remains within the product's goal.

## Technical decisions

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

- dHash prioritizes a small first integration and avoids integrating an untested PDQ WASM build. It does not claim to be equivalent to PDQ, nor to be enough because there are few records. If search fails, replacing the global descriptor with PDQ is evaluated. If localization fails, pHash per region is evaluated.
- 8 × 8 rather than 16 × 16: larger regions are more stable under WhatsApp recompression.
- One profile is chosen for the demo before registering the final references. No algorithm menu and no compatibility layer for prototypes.
- dHash describes luminance, so a color signal is kept explicitly. The [ImageHash](https://github.com/JohannesBuchner/imagehash#rationale) documentation distinguishes both kinds of information. The regional color descriptor is a decision to evaluate, not a validated solution.
- The thresholds 10 and 12 and the distance ranges from the starting document are not facts; they are measured with the team's images. A distance is not a probability of manipulation.
- A flat region may have an unreliable dHash but still carry color information. It is not discarded automatically: the comparator considers which signals are usable, including texture appearing in a previously uniform area.
- Initial scope: the same framing, with rescaling and recompression. Crops, mirroring, rotations and screenshots with margins are tested to understand their failures but are not promised. Offset sweeping and ORB come after the main walkthrough: a shift does not solve the scale changes a crop introduces.
- Ruled out: Ethereum and Arweave (payments and wallets), IPFS (someone has to pin the files, so it is a server again) and a transparency log with witnesses (weeks of infrastructure).

## Rules

Record and protocol:

- Each Merkle leaf commits to the index, the structure descriptor, the color descriptor and the quality signals used. The signature also protects the root, the global fingerprint and the full profile needed to interpret them.
- A date declared by the device, if included, is signed but remains a declaration.
- The signed and timestamped bytes have a concrete canonical serialization. The OpenTimestamps proof is stored separately from the content it seals, to avoid a circular dependency.
- Resending a record must not create duplicates. A retry reuses the record already built: no new date, no new signature.
- The app keeps the initial record. If a registered file changes, its reference is not silently replaced. The first processed version is the available reference; this does not guarantee it corresponds to the moment of capture.

Wording and claims (adjustments to the starting document):

- "Not registered" becomes "We found no match": a failed search does not prove the absence of a record.
- "Altered afterwards" becomes "Differences detected relative to the reference": the comparison alone does not determine the causal history or the moment of an edit.
- The visual result, the manifest integrity and the temporal status are reported separately. Ambiguous matches and inconclusive analyses are possible outcomes.
- A valid signature does not rule out a false visual match. The index can return a valid but wrong reference, and can omit results.
- Color is added; converting everything to grayscale would lose part of the requirement.
- The Merkle root does not replace the descriptors needed for comparison. A salt does not hide descriptors published alongside it; absolute visual privacy of the fingerprints is not promised.
- A shared rescaling implementation reduces differences between platforms, but decoding, orientation and color must also be checked.
- ML-DSA provides post-quantum resistance by the standard's design; it does not guarantee a twenty-year lifetime, nor that a web application cannot suffer key theft. [FIPS 204](https://csrc.nist.gov/pubs/fips/204/final).
- OpenTimestamps proves existence before a point in time, not authorship or capture on that date. The comparison works while the timestamp is still pending. [OpenTimestamps](https://opentimestamps.org/#how-it-works).

Limits:

- Images that were never registered have no reference; a deepfake generated from scratch cannot be checked.
- The record covers what happened after registration, not before.
- Heavy crops, rotations and strong filters are harder to tolerate than recompression.

## Contract

Agreed at the start by both coders.

| Operation | Input | Output |
| --- | --- | --- |
| Compute fingerprints | Local image | Processing profile, global fingerprint and 64 descriptors with indices and quality signals |
| Create record | Fingerprints and local key | Signed manifest and stable identifier |
| Register | Signed manifest | Receipt confirmation and timestamp status |
| Search | Global fingerprint and compatible profile | List of candidates with distance |
| Verify manifest | Manifest file | Integrity and signature; date in a separate result |
| Compare | Query fingerprints and verified reference | Visual result and regions with normalized coordinates, distances and status |

## Team

| Owner | Own work | Deliverable for the rest |
| --- | --- | --- |
| Coder 1: vision and app | Fingerprint module, comparison, region coordinates, gallery integration, queue and registration states | Module reusable by the website, simple test runner and app on the demo phone |
| Coder 2: registry and verifier | Manifest, client-side signing, Merkle, server, search, timestamp and website | API, registration module for the app and screen that draws the regions returned by the comparator |
| Prompting and technical research | Test variants, execution, measurements, research on blockers and reproduction of failures | Reproducible cases and a report of what works and what fails |
| Marketing, research and photography | Use case, photos, actual location of the edits, clarity of the copy, script and rehearsal | Visual material, understandable walkthrough and demo with a recorded backup |

Coder 1 decides the processing and the visual rule together with whoever evaluates. Coder 2 decides the serialization and verification of the record. The two freeze the contract together. The evaluation person does not modify the engine without coordinating with its owner. The photographer and the evaluation person share the image set: one produces and documents the material, the other measures the results.

## Work plan

1. **A small walkthrough everyone can run.** Choose the phone and browser, one photo, one modification and the contract. Coder 1 computes and compares fingerprints. Coder 2 prepares the interface with sample data, registration and search. Photography produces the cases. Evaluation builds the report. OpenTimestamps is tested early.
2. **Real reference and real map.** Select a photo manually, compute its fingerprints, sign, register, search from a copy and draw the regions returned by the engine. No preloaded boxes as the detector's result.
3. **Measure and connect the automatic input.** Tune with the calibration set, freeze the profile and evaluate with separate photos. Connect the usual camera and the queue. Validate the same processing between app and web and check retries.
4. **Finish the experience.** Download and import the manifest, check timestamp states, rehearse the copy and record a real run as backup. The imported manifest avoids depending on search; verifying a Bitcoin chain without the necessary data is not promised.

Schedule (Buenos Aires time):

| Time | What |
| --- | --- |
| 12:00–13:00 | Calibrate the threshold with the original photo, the WhatsApp copy and the edited one (if it fails, switch to pHash). Test OpenTimestamps CORS. Register the demo photos early. |
| 13:00–14:30 | Registration flow |
| 14:30–16:00 | Verifier with overlay |
| 16:00–17:00 | UI and deploy |
| 17:00 | Code freeze, backup video and rehearsal |
| 17:30–18:00 | Slides |

## MVP scope

Diagram: [mvp-diagram.excalidraw](mvp-diagram.excalidraw) (open at excalidraw.com).

- Must-have: the full register and verify flow with the box over the detected area.
- Extras, in order: offset search (light crops), visible inclusion proof, installable on the phone as a PWA.
- Next step for the pitch: a browser extension (right-click "verify with ogproof") and an npm library for platforms.
- Cut: PDQ (only as the fallback above), a Firecrawl monitor that crawls sites for altered versions of registered photos, video and PDF.
- Out of scope: two mobile platforms, real identity verification, reconstruction of the original, before/after, video and documents, selective disclosure, ORB alignment and an own transparency log.

## Readiness tests

Eight starting photos: four to calibrate and four to evaluate. All variants of a photo stay in the same group. For each: an exact copy, recompression, rescaling, a localized color change and a localized content modification. Add comparisons with other photos, especially similar scenes. This is a small functional set for the demo, not evidence of a general accuracy rate.

The report includes:

- How many queries retrieve the correct reference and how many retrieve another one.
- How many images without content edits show at least one false alert.
- How many edits are localized and how many healthy areas are flagged with them.
- Search failures, also counted as failures of the full walkthrough.
- Observed processing time and registration confirmation time on the demo phone.
- Result of modifying a fingerprint, a color descriptor or a manifest parameter: verification must reject it.
- Result of resending and of registering offline: visible queue and no duplicates on retry.
- Query with a local manifest and search disconnected.

The benchmark the team had been reading evaluates retrieval and localization separately and finds limitations in localization via block hashes. It is a reason to measure this detector, not evidence that the combination works. [Study, section 5.5](https://arxiv.org/html/2610.04151v1#S5.SS5).

## Presentation (two to three minutes)

1. "I take a photo with my usual camera." The app goes from pending to registered when it receives confirmation. No promise of a background time that has not been observed.
2. Query a recompressed copy: show the real result and explain the tolerance to file changes.
3. Query a copy with a localized modification: box over the detected area. The original is not uploaded or reconstructed for the comparison.
4. Open the record detail: signing key, valid signature and date status. Show an earlier record with a confirmed timestamp and distinguish it from the new one.
5. If time allows, import the manifest with search disconnected and repeat the check.

Presentation line: "We register a fingerprint of your photos and help you flag differences when a copy shows up, without storing the original." An alternative closing line from the MVP summary: "Adobe keeps the proof inside the file and WhatsApp strips it; we take it out of the file, show what changed, and you don't need to trust anyone."

## Early choices and open questions

The project overview listed this stack: TypeScript with Bun on the server, `@noble/post-quantum` for ML-DSA, SQLite for storage, React with Vite on the frontend deployed on Vercel, and Firecrawl for the monitor extension.

Open at the time of writing: team size and profiles, whether prior code was allowed, whether the demo ran on Vercel or on the laptop, and which tool would edit the demo photo.

## Sources

- [C2PA limitations in 2026](https://www.swisstrustlayer.com/blog/c2pa-content-credentials-limitations-2026)
- [C2PA adoption in 2026](https://www.eyesift.com/faq/c2pa-content-credentials-2026-cryptographic-provenance-adoption/)
- [SynthID Detector update (Google, December 10, 2026)](https://blog.google/innovation-and-ai/technology/ai/new-updates-to-synthid-detector)
- [NSA notice on post-quantum cryptography](https://www.darkreading.com/cybersecurity-operations/us-post-quantum-encryption-warning-ai-cracks-armor)
- [Deepfakes of the week of December 4 to 10, 2026](https://www.resemble.ai/resources/the-deepfake-watchlist-week-of-december-4-to-10-2026)
- [@noble/post-quantum](https://jsr.io/@noble/post-quantum/0.7.1/README.md)
- [ImageHash rationale](https://github.com/JohannesBuchner/imagehash#rationale)
- [FIPS 204](https://csrc.nist.gov/pubs/fips/204/final)
- [OpenTimestamps](https://opentimestamps.org/#how-it-works)
- [Watermark and fingerprint benchmark, section 5.5](https://arxiv.org/html/2610.04151v1#S5.SS5)
