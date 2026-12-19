# ogproof: research base

As of 2026-12-19 · Andrea

This is the base document for ogproof as a research project. It says what we want to achieve and why, what we already decided, and what is still open. Detailed research lives in the companion files listed at the end.

## In one sentence

ogproof wants a file to carry its author's post-quantum signature **inside its own content**, so that anyone can verify who signed it with only the author's public key, even after the file was recompressed, resized or screenshotted, and without any per-file registry.

## The problem

Today, proving where a photo (or audio, or video) came from depends on things that get lost or that someone else controls.

- **Metadata is erased by accident.** EXIF, XMP and C2PA manifests live next to the content, in a box inside the file. WhatsApp, social networks, screenshots and re-exports throw that box away. The content survives; the proof does not.
- **Registries are central points of trust.** The ogproof hackathon MVP needed a server or log to find the original. Adobe's Content Credentials needs Adobe's lookup service to recover durable credentials. Whoever runs the registry can disappear, censor, or be compromised.
- **Current signatures will not survive quantum computers.** The classical signatures used today (ECDSA, Ed25519, RSA) can be broken by a large quantum computer. A provenance signature is meant to be checked years later, so it should be post-quantum from day one.
- **Generated and edited content is cheap.** It is getting harder to tell an original from a manipulated or synthetic copy, which makes a verifiable link to the author more valuable.

## What we want to achieve

1. **Self-contained verification.** The proof travels inside the content (pixels, samples, frames), not in metadata and not in a database. Why: it is the only place that survives normal redistribution.
2. **No per-file registry.** Each person publishes one public key, once, like an SSH or PGP key. Why: it removes the central server as a point of trust and failure; the hackathon MVP needed one record per file.
3. **Unforgeable.** Nobody without the author's secret key can make content look signed by them, including by copying a mark from one file to another. Why: this is the property cryptography can actually guarantee, so it is the core promise.
4. **Costly to remove.** Removing the mark should require visibly damaging the content. Why: a strictly unremovable mark is impossible in theory (Watermarks in the Sand) and in practice (UnMarker); "costly to remove" is achievable and measurable.
5. **Post-quantum.** The signature must resist quantum attacks. Why: long-lived provenance, and it is the differentiator the project started with.
6. **Same engine, different embedders.** One shared layer (fingerprint, signature, verification) and one embedding module per media type. Why: "any format" is not possible with one technique, but it is possible as an architecture.

## What it proves and what it does not

A verified mark proves: **this key signed content that looks like this.** That is the whole promise, and it should be stated exactly like that.

It does not prove:

- That the content is true, unedited before signing, or not AI-generated. It proves who signed it, not what happened before.
- When it was signed. A mark inside a file cannot prove its own date; that needs an external anchor (for example OpenTimestamps).
- Anything when there is no mark. "No mark found" is not "fake".
- Anything for formats with no perceptual slack (code, binaries, encrypted files, archives). Those keep using classic detached signatures.

## The research question

**Can a publicly verifiable post-quantum signature be embedded in an image so that it survives normal redistribution and removing it requires visible degradation?**

Why this question: it is concrete, measurable, and open. Fairoze et al. (Google DeepMind and Berkeley, 2025) showed the construction is possible in theory but its pieces break today. DeepSignature (2026) tries it with classical signatures. Nobody has closed it with a post-quantum signature.

## How it works (current design)

Signing:

1. Compute a perceptual fingerprint of the content (a DINOv2 or SSCD vector for images).
2. Turn it into a stable bit string `h` with a fuzzy extractor, so small changes (JPEG, resize) give the same `h`.
3. Sign `m = Hash(domain tag || h)` with UOV (uov-Is).
4. Wrap the 96-byte signature in an error-correcting code and embed it as an invisible watermark.

Verifying:

1. Extract the watermark bits and decode the error-correcting code. Failure means "no readable mark".
2. Recompute the fingerprint of the received file and reconstruct `h`.
3. Check the signature against the author's public key (or try known keys; each check takes about 0.1 ms).

## Decisions taken so far

| Decision | Why |
| --- | --- |
| Goal is "unforgeable and costly to remove", not "unremovable" | Unremovable is impossible; this framing is honest and measurable |
| Concept: publicly-detectable watermark (Fairoze et al. 2025) | It is the formal name for exactly what we want, with a security proof to build on |
| Signature: UOV, parameter set uov-Is (96 bytes = 768 bits), NIST level 1 (proposed, pending confirmation) | The only post-quantum signature that fits in a 1024-bit watermark. SQIsign v3.0 is 200 bytes, ML-DSA-44 is 2,420 bytes |
| One public key per person (UOV public key is 66 KB, published once) | Replaces the per-file registry; UOV's huge key costs nothing when it does not travel with each file |
| Not SHRINCS | Stateful, grows 16 bytes per signature, minimum 324 to 548 bytes; designed for wallets that sign once or twice |
| Start with images | Most open models and benchmarks exist for images; video and audio come after |
| Watermark: Chunky Seal (1024 raw bits) as the reference | Highest published capacity; leaves about 773 usable bits after error correction |
| Keep ML-DSA for any detached manifest | No size limit there, and it is a final standard (FIPS 204) |

## Known risks

- **No cryptographic margin.** uov-Is sits exactly at 2^143 operations, the NIST level 1 minimum. If attacks improve, parameters grow and the signature stops fitting.
- **No channel margin.** 768 signature bits leave about 5 spare bits after error correction. Heavy crops may break decoding.
- **Not standard yet.** UOV is a NIST round 3 candidate (May 2026, about two years of evaluation).
- **The fingerprint is the weak link.** If an attacker can craft a different image with the same fingerprint, they forge the signature without touching the cryptography.
- **The watermark is expensive.** Chunky Seal has about 1.8 billion parameters and needs a GPU.

## How we will measure success

- Correct verification rate after each transformation (JPEG, resize, crop, screenshot, messaging apps).
- False positive rate (target below 1 in a million).
- Forgery rate under copy and fingerprint-collision attacks (target: zero for copy attacks).
- Removal cost: perceptual damage (PSNR, SSIM, LPIPS) an attacker needs to erase the mark.
- Signing and verification time.

## Phases

1. **Crypto-only prototype.** UOV signature in the least significant bits of a "rounded" image hash (Fairoze warmup). Isolates the cryptography from the vision part.
2. **Bit budget.** Measure Chunky Seal's real bit error rate on our transformations and choose the error-correcting code.
3. **Stable fingerprint.** Compare DINOv2 and SSCD with a fuzzy extractor; measure how often `h` is reconstructed exactly.
4. **Full pipeline.** Fingerprint + UOV + error correction + watermark, end to end.
5. **Attacks.** UnMarker, diffusion regeneration, fingerprint collisions; plot detection against remaining quality.
6. **Second modality.** Audio or rendered PDFs, to test "same engine, different embedder".

## Open questions

- Do we accept NIST level 1 (comparable to AES-128) as the target? It is what makes everything fit.
- Is a GPU available for running and possibly fine-tuning the watermark model?
- How much real entropy does the binarized fingerprint have? It bounds the real security level.
- Where do public keys live (personal website, a directory, a DID) and how are they revoked?
- Do we add an external timestamp (OpenTimestamps) to prove when something was signed?

## Companion documents

- [08-signed-watermark-research-report.md](08-signed-watermark-research-report.md): signed watermarks, state of the art by file type, attacks.
- [09-publicly-detectable-watermark-deep-dive.md](09-publicly-detectable-watermark-deep-dive.md): the Fairoze construction, forging versus removing, removal cost.
- [10-signed-watermark-reading-list.md](10-signed-watermark-reading-list.md): annotated reading list.
- [11-uov-research.md](11-uov-research.md): UOV deep dive, with 15 sources.
