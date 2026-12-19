# Signed-watermark research: overview

As of 2026-12-19 · Andrea

Entry point for ogproof as a research project: what we want to achieve and why, what is decided, and what is still open. Details live in the two documents linked at the end.

## Goal

ogproof wants a file to carry its author's post-quantum signature **inside its own content**, so that anyone can verify who signed it with only the author's public key, even after the file was recompressed, resized or screenshotted, and without any per-file registry.

## The problem

Proving where a photo, audio clip or video came from depends today on things that get lost or that someone else controls.

- **Metadata is erased by accident.** EXIF, XMP and C2PA manifests live next to the content, in a box inside the file. WhatsApp, social networks, screenshots and re-exports throw that box away. The content survives; the proof does not.
- **Registries are central points of trust.** The ogproof hackathon MVP needed a server or log to find the original. Adobe's Content Credentials needs Adobe's lookup service to recover durable credentials. Whoever runs the registry can disappear, censor, or be compromised.
- **Current signatures will not survive quantum computers.** ECDSA, Ed25519 and RSA can be broken by a large quantum computer. A provenance signature is checked years later, so it should be post-quantum from day one.
- **Generated and edited content is cheap.** Telling an original from a manipulated or synthetic copy is getting harder, which makes a verifiable link to the author more valuable.

## What we want to achieve

| Goal | Why |
| --- | --- |
| **Self-contained verification**: the proof travels inside the content (pixels, samples, frames), not in metadata or a database | It is the only place that survives normal redistribution |
| **No per-file registry**: each person publishes one public key, once, like an SSH or PGP key | Removes the central server as a point of trust and failure; the hackathon MVP needed one record per file |
| **Unforgeable**: nobody without the author's secret key can make content look signed by them, including by copying a mark from one file to another | This is the property cryptography can actually guarantee, so it is the core promise |
| **Costly to remove**: removing the mark requires visibly damaging the content | A strictly unremovable mark is impossible in theory (Watermarks in the Sand) and in practice (UnMarker); "costly to remove" is achievable and measurable |
| **Post-quantum** | Long-lived provenance, and it is the differentiator the project started with |
| **Same engine, different embedders**: one shared layer (fingerprint, signature, verification) and one embedding module per media type | "Any format" is not possible with one technique, but it is possible as an architecture |

## What it proves and what it does not

A verified mark proves: **this key signed content that looks like this.** That is the whole promise, stated exactly like that.

It does not prove:

- That the content is true, unedited before signing, or not AI-generated. It proves who signed it, not what happened before.
- When it was signed. A mark inside a file cannot prove its own date; that needs an external anchor such as OpenTimestamps.
- Anything when there is no mark. "No mark found" is not "fake".
- Anything for formats with no perceptual slack (code, binaries, encrypted files, archives). Those keep using classic detached signatures.

## Research question

**Can a publicly verifiable post-quantum signature be embedded in an image so that it survives normal redistribution and removing it requires visible degradation?**

It is concrete, measurable and open. Fairoze et al. (Google DeepMind and Berkeley, 2025) showed the construction is possible in theory but its pieces break today. DeepSignature (April 2026) tries it with classical signatures. Nobody has closed it with a post-quantum signature. Background: [signed-watermarks.md](signed-watermarks.md#publicly-detectable-watermarks).

## Current design

Signing:

1. Compute a perceptual fingerprint of the content (a DINOv2 or SSCD vector for images).
2. Turn it into a stable bit string `h` with a fuzzy extractor, so small changes (JPEG, resize) give the same `h`. Where the extractor's per-file helper data travels is unresolved ([bit budget](uov-signature.md#bit-budget-in-the-watermark)).
3. Sign `m = Hash(domain tag || h)` with UOV (uov-Is). The exact serialization and the layout of every variant are in [message-layout.md](message-layout.md).
4. Wrap the 96-byte signature in an error-correcting code and embed it as an invisible watermark.

Verifying:

1. Extract the watermark bits and decode the error-correcting code. Failure means "no readable mark".
2. Recompute the fingerprint of the received file and reconstruct `h`.
3. Check the signature against the author's public key, or try known keys (about 0.1 ms each).

## Decisions

| Decision | Why |
| --- | --- |
| Goal is "unforgeable and costly to remove", not "unremovable" | Unremovable is impossible; this framing is honest and measurable |
| Concept: publicly-detectable watermark (Fairoze et al. 2025) | The formal name for exactly what we want, with a security proof to build on |
| Signature: UOV, parameter set uov-Is (96 bytes = 768 bits), NIST level 1 (proposed, pending confirmation) | The only post-quantum signature that fits in a 1024-bit watermark ([comparison](uov-signature.md#alternatives)) |
| One public key per person (66 KB, published once) | Replaces the per-file registry; UOV's huge key costs nothing when it does not travel with each file |
| Not SHRINCS | Stateful, grows 16 bytes per signature, minimum 324 to 548 bytes; designed for wallets that sign once or twice |
| Start with images | Most open models and benchmarks exist for images; video and audio come after |
| Watermark: Chunky Seal (1024 raw bits) as the reference | Highest published capacity ([bit budget](uov-signature.md#bit-budget-in-the-watermark)) |
| Keep ML-DSA for any detached manifest | No size limit there, and it is a final standard (FIPS 204) |

## Known risks

- **No cryptographic margin.** uov-Is sits exactly at the NIST level 1 minimum (2^143 operations). If attacks improve, parameters grow and the signature stops fitting.
- **No channel margin.** 10 bits are left after error correction, less than the helper data a fuzzy extractor needs. Heavy crops may break decoding.
- **Not standard yet.** UOV is a NIST round 3 candidate (May 2026, about two years of evaluation).
- **The fingerprint is the weak link.** An attacker who crafts a different image with the same fingerprint forges the signature without touching the cryptography.
- **The watermark is expensive.** Chunky Seal has about 1.8 billion parameters and needs a GPU.

Details: [signature risks](uov-signature.md#risks-and-open-questions), [pieces that break](signed-watermarks.md#the-pieces-that-break-today).

## Success metrics

- Correct verification rate after each transformation (JPEG, resize, crop, screenshot, messaging apps).
- False positive rate, below 1 in a million.
- Forgery rate under copy and fingerprint-collision attacks; zero for copy attacks.
- Removal cost: the perceptual damage (PSNR, SSIM, LPIPS) an attacker needs to erase the mark.
- Signing and verification time.

## Phases

1. **Crypto-only prototype.** UOV signature in the least significant bits of a "rounded" image hash ([Fairoze warmup](signed-watermarks.md#warmup-version)). Isolates the cryptography from the vision part.
2. **Bit budget.** Measure Chunky Seal's real bit error rate on our transformations and choose the error-correcting code.
3. **Stable fingerprint.** Compare DINOv2 and SSCD with a fuzzy extractor; measure how often `h` is reconstructed exactly.
4. **Full pipeline.** Fingerprint, UOV, error correction and watermark, end to end.
5. **Attacks.** UnMarker, diffusion regeneration, fingerprint collisions; plot detection against remaining quality.
6. **Second modality.** Audio or rendered PDFs, to test "same engine, different embedder".

## Open questions

- Do we accept NIST level 1 (comparable to AES-128) as the target? It is what makes everything fit.
- Is a GPU available for running and possibly fine-tuning the watermark model?
- How much real entropy does the binarized fingerprint have? It bounds the real security level.
- Where do public keys live (personal website, a directory, a DID, GitHub) and how are they revoked?
- Do we add an external timestamp (OpenTimestamps) to prove when something was signed?

## Further reading

- [signed-watermarks.md](signed-watermarks.md): where a mark can live, the publicly-detectable watermark, forging versus removing, removal cost, attacks and sources.
- [uov-signature.md](uov-signature.md): how UOV works, parameters, security history, alternatives, bit budget, implementations and sources.
- [message-layout.md](message-layout.md): every field of variants A, B and C against the watermark capacity, as a single block and across regions.
- [offline-verification-case.md](offline-verification-case.md): the test every phase is judged against, the allowed and forbidden inputs, and where each file-specific bit comes from.
