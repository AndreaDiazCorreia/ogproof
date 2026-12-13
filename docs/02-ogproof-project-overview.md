# ogproof: Verifiable Photo Authenticity (Project Overview)

**Name:** ogproof
**Event:** SHIP BA, Buenos Aires, December 13, 2026

A way to sign the photos you already have so that, if someone alters them, it can be proven what changed, even if the image went through WhatsApp, Instagram or a screenshot.

---

## The problem

With today's image generators, a real photo can be edited in seconds in a way that is impossible to detect with the naked eye: a person is added, a sign is changed, a document is altered. Altered images circulate every week, for example the fake International Criminal Court arrest warrant that went viral in the Philippines in December 2026. The most painful case is photos of people modified without their consent.

Today there are two kinds of tools to deal with this, and both have significant gaps.

### 1. Content Credentials (C2PA)

This is the industry standard. Cameras such as the Nikon Z9, the Sony Alpha or the Google Pixel, and tools such as Photoshop, sign the image and store that signature **inside the file's metadata**. It has three problems:

- **Platforms strip the signature.** WhatsApp, Instagram, X, TikTok, a screenshot or a simple resize remove the metadata when recompressing the image. Exactly where fakes circulate, the credential disappears.
- **It doesn't say what changed.** It only reports whether the image was altered or not, without pointing to the modified area.
- **It uses cryptography that is already considered at risk.** It signs with ECDSA or RSA certificates. In December 2026 the NSA called for migration to post-quantum cryptography, and Google will stop trusting certificate authorities with P-256 keys starting March 15, 2027. A photo used as evidence has to remain verifiable for decades.

### 2. AI detectors (SynthID and similar)

Google updated its SynthID Detector on December 10, 2026. These detectors recognize **AI-generated images that carry a watermark**, but they don't detect a targeted edit on a real photo, which is precisely the most believable kind of manipulation. Also, they answer with probabilities, not with proof.

**In short:** today there is no practical way for a person to protect their own photos and be able to show, in a way anyone can verify, that a circulating version was altered and where.

---

## The proposed solution

The core idea is to **take the proof out of the file**. Instead of storing the signature inside the image, where any platform can strip it, we publish it in a **public registry** from which it cannot be deleted.

### How it works

**When registering a photo:**

1. You upload a photo you already have (from your gallery, your camera or your computer). There's no need to take it with any special app.
2. The image is split into a grid of blocks and a **perceptual fingerprint** is computed for each block: a value that doesn't change when WhatsApp recompresses the image, but does change when someone edits that block. A global fingerprint of the whole image is also computed.
3. The block fingerprints are organized into a **Merkle tree**, and its root is signed with **ML-DSA**, NIST's post-quantum signature standard (FIPS 204).
4. The record (fingerprints, signature, public key and date) is published in an append-only **transparency log**, the same idea the web uses for security certificates. Whatever goes into the log cannot be modified without it being noticed.

All of this happens when the photo is uploaded: you keep publishing it wherever you want, as always.

**When verifying a suspicious image:**

1. The image is uploaded, even if it has lost all its metadata.
2. Its global fingerprint is computed and the most similar original is searched in the log.
3. The post-quantum signature is verified, along with the fact that the record is really in the log.
4. The fingerprints are compared block by block and **the altered areas are marked in red**, together with who signed the original and when.

### How it differs

| | C2PA | AI detectors | Our proposal |
| --- | --- | --- | --- |
| Survives WhatsApp and Instagram | No, metadata is stripped | Yes, if there's a watermark | Yes, the proof is in the log |
| Shows which part changed | No | No | Yes, by blocks |
| Detects edits on real photos | Only if the credential is kept | No | Yes |
| Type of answer | Cryptographic proof | Probability | Cryptographic proof |
| Resistant to quantum computers | No (ECDSA or RSA) | Not applicable | Yes (ML-DSA) |

### Main use case

> "Protect your photos before you post them."

A person uploads the photos they already have to the system, before posting them on social media. If someone later downloads one of them, alters it with AI and spreads it, anyone (she herself, a journalist, a platform) can run the altered version through the verifier and get public proof that it was modified, of which area was touched, and that the original existed before.

**Extension:** a monitor that periodically crawls sites with Firecrawl looking for images similar to registered ones, and alerts when an altered version appears.

### Limits (and why we state them)

- **It doesn't work for images that were never registered.** If someone generates a deepfake of a person from scratch, there's no original to compare against.
- **It proves what happened after registration, not before.** The record shows that the photo existed in that version since that date and detects any later alteration, but it doesn't certify that the photo wasn't edited before registering it. For the use case (protecting your photos from third-party alterations) that's exactly what matters.
- **Heavy crops, rotations and strong filters** are harder to tolerate than recompression. Calibrating that limit is the main technical challenge.

---

## Tech stack

- **TypeScript with Bun** on the server.
- **`@noble/post-quantum`** for ML-DSA signatures.
- **`sharp`** to process images and compute perceptual fingerprints.
- **SQLite** for the append-only log with a Merkle tree.
- **React with Vite** on the frontend, deployed on **Vercel**.
- **Firecrawl** for the monitor (extension).

## Demo

1. We upload a photo (for example, one we took of the jury with a phone) and it gets signed and registered.
2. We send it through WhatsApp and download it: the verifier recognizes it without metadata and says "no changes".
3. Someone edits it with AI and we upload it: a red box appears over the exact modified area, with "original signed at 18:32, valid post-quantum signature".

---

## Sources

- [C2PA limitations in 2026](https://www.swisstrustlayer.com/blog/c2pa-content-credentials-limitations-2026)
- [C2PA adoption in 2026](https://www.eyesift.com/faq/c2pa-content-credentials-2026-cryptographic-provenance-adoption/)
- [SynthID Detector update (Google, December 10, 2026)](https://blog.google/innovation-and-ai/technology/ai/new-updates-to-synthid-detector)
- [NSA notice on post-quantum cryptography](https://www.darkreading.com/cybersecurity-operations/us-post-quantum-encryption-warning-ai-cracks-armor)
- [Deepfakes of the week of December 4 to 10, 2026](https://www.resemble.ai/resources/the-deepfake-watchlist-week-of-december-4-to-10-2026)
- [@noble/post-quantum](https://jsr.io/@noble/post-quantum/0.7.1/README.md)
