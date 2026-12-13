# ogproof: Research on the Photo Authenticity Landscape

*December 13, 2026*

## Conclusion

The idea has a direct competitor: Adobe already lets you sign existing photos and recover the credential after a platform strips the metadata. But nobody solves three things at once, and that's where our project fits: **show the exact area that was edited, verify without trusting a company, and not touch the photo's pixels**.

What exists today falls into three families. Signatures in metadata (C2PA) are lost as images circulate. Invisible watermarks (TrustMark, SynthID) survive recompression, but a heavy crop or an AI regeneration erases them, and they also modify the image. Perceptual fingerprints (PDQ, pHash) don't modify the image and are already used at scale, for example in StopNCII, but they only answer "same photo or not", without saying what changed.

The recommendation is to keep the core of the project and change the pitch: stop saying "we're the first to survive WhatsApp" (Adobe does it), and instead say "we're the only ones who tell you which part was changed, with proof anyone can verify without trusting anyone".

## Existing projects

None of these marks the edited area; the closest to our idea is Adobe Content Authenticity.

| Project | What it does | Existing photos | Survives WhatsApp | Marks the edited area | Verification without trusting a company |
| --- | --- | --- | --- | --- | --- |
| [Adobe Content Authenticity](https://blog.adobe.com/en/publish/2025/04/24/adobe-content-authenticity-now-public-beta-helps-creators-secure-attribution) | Free web app in beta: signs up to 50 JPG or PNG per batch with C2PA and recovers stripped credentials | Yes | Yes, with watermark and lookup | No | No, depends on Adobe's repository |
| [Durable credentials (C2PA + TrustMark)](https://contentauthenticity.org/blog/digital-watermarking-interoperable-durable-content-credentials) | Invisible watermark with an identifier to look up the credential on each company's server | Yes | Yes, except heavy crops | No | No |
| [ProofMode (Guardian Project)](https://starling.stanford.edu/prototypes/proofmode-authentication/) | App that signs with OpenPGP at capture and records the hash in Bitcoin with OpenTimestamps | No, only at capture | No, uses exact hash | No | Yes |
| [Numbers Protocol](https://pl.xyz/blog/meet-numbers-protocol-building-authenticity-in-the-age-of-generative-ai) | Capture app that records each photo on a blockchain when taken | No, only at capture | Not described | No | Partial |
| [StopNCII](https://stopncii.org/faq/) | Computes a PDQ fingerprint of intimate images on your device and platforms block matches | Yes | Yes, perceptual fingerprint | No, only blocks | No, it's a central service |
| [SynthID Detector (Google)](https://blog.google/innovation-and-ai/technology/ai/new-updates-to-synthid-detector) | Detects AI watermarks from Google, OpenAI, NVIDIA and others, and reads C2PA | Not applicable | Yes | No | No |

## Base technologies in use today

An open benchmark from October 2026 compared 12 watermarks and 35 fingerprints: no family is enough on its own, and together they cover 69% of altered copies.

| Technology | How it works | Strength | Weakness |
| --- | --- | --- | --- |
| Signature in metadata (C2PA) | Cryptographic signature stored in the file | Strong proof as long as the file doesn't change | Platforms strip it; signs with ECDSA or RSA |
| Invisible watermark (TrustMark, SynthID, PixelSeal) | Hides bits in the pixels | All tested ones survive JPEG quality 75 | A 70% crop leaves TrustMark near random; TrustMark gives false positives on 5.9% to 15.3% of unmarked images; modifies the photo |
| Perceptual fingerprint (PDQ, pHash, DINOv2) | Summarizes visual content in a comparable code | Doesn't touch the image; PDQ is open source and used at scale | Only says "same photo or not"; the best openly licensed one (DINOv2) recognizes 65% of transformed copies |
| Timestamp (OpenTimestamps) | Anchors a hash in Bitcoin | Proof of existence without trusting anyone | With an exact hash, any recompression breaks the match |
| Transparency log | Append-only record with a Merkle tree | Anyone can detect if history is rewritten | Someone has to operate it; almost never used for images |

PDQ, from Meta, uses a Hamming distance of 31 or less as the match threshold and has a WASM implementation, usable from TypeScript.

## The gap: what nobody solves yet

Four problems remain open, and the project can tackle all four.

1. **Where it was edited.** Every tool answers "it's the same photo" or "it was altered". None points to the area. For an affected person, showing the box around what was changed is the difference between a suspicion and proof.
2. **Trusting a company.** Durable credentials recover the proof from Adobe's or Digimarc's server. If the company shuts down, changes the rules or is attacked, the proof depends on it. A transparency log lets anyone verify on their own.
3. **Modifying the photo to protect it.** Watermarks alter the pixels, and the benchmark shows they can even shift the ISCC fingerprint of 62% of images. A perceptual fingerprint doesn't touch the image.
4. **Cryptography with an expiration date.** C2PA signs with ECDSA or RSA. A photo used as evidence has to remain verifiable in 20 years, and the NSA called for migration to post-quantum cryptography.

There's a deeper argument for the pitch: Starling Lab (Stanford) argues that detecting AI is a losing race, and that the way out is to prove the origin of what's real. They call it the "liar's dividend": when everything can be fake, anyone can dismiss a real photo by saying "it's AI".

## Possible solutions for the project

The recommended base is A; C is the best add-on because it's cheap and leverages Andrea's experience with Bitcoin.

| Option | What it adds | Cost at the hackathon | Recommendation |
| --- | --- | --- | --- |
| A. Per-block fingerprints + transparency log + ML-DSA signature | Search without metadata, edited area, open verification, doesn't touch the photo | It's the current plan | Core |
| B. Use PDQ for the global fingerprint | Search with an algorithm proven at scale instead of our own | Low: there's a WASM version | Yes, if the WASM loads fast; if not, our own pHash |
| C. Anchor the log root in Bitcoin with OpenTimestamps | Date impossible to forge, without trusting even us | Low: one call per batch | Yes, as the first extra |
| D. Add a TrustMark watermark | More robust search when the global fingerprint fails | Medium: it's Python and modifies the photo | Not at this event; mention as future work |
| E. Per-block fingerprints with embeddings (DINOv2) | More tolerance to filters and crops | High: requires a model and a GPU | No; mention as future work |
| F. Firecrawl monitor | Alerts when an altered version appears on a site | Medium | Extra, after C |

With A + B + C, the pitch becomes: the photo isn't touched, the proof can't be erased, the date is anchored in Bitcoin, the signature resists quantum computers, and the verifier shows you what was changed.

## Use cases

For the pitch it's best to pick one main case; ordinary people protecting their photos is the easiest to tell and the most emotional.

| Case | Who | Concrete problem | What the project gives them |
| --- | --- | --- | --- |
| Protect your personal photos (main) | Anyone who posts photos | Someone edits one of their photos with AI and spreads it | Public proof that it was altered, of which area, and that the original existed before |
| Journalism and photojournalism | Media outlets, freelance photographers | Real photos get called "AI" (the liar's dividend) | Proof that the published photo is the same one they registered, even if it circulates recompressed |
| Legal evidence and insurance | Lawyers, insurers, forensic experts | Photos of an incident or evidence that can be manipulated later | Record with an anchored date and detection of any later change |
| Real estate and marketplaces | Sellers, buyers | Property or product photos retouched after posting | Verify that the listing photo is the registered one |
| Human rights documentation | NGOs, defenders | Photos of abuses discredited as fake | Like ProofMode, but accepting existing photos and showing the edited area |
| Artists and creators | Illustrators, photographers | Copies of their work modified without permission | Prove authorship and what was altered |

One limit we need to state: for intimate images the system shouldn't publish the fingerprint carelessly, because the benchmark warns that inverting a fingerprint can reveal content. StopNCII solves that case with a private service.

## Beyond images

The same engine (per-part fingerprints, Merkle tree, post-quantum signature and log) works for other kinds of content; only what a "part" is and how its fingerprint is computed change. For today the core is still images; this is the future path and an argument for the pitch.

| Content | What a "part" is | Fingerprint | What the verifier shows | Effort on top of the core |
| --- | --- | --- | --- | --- |
| PDFs and scanned documents (contracts, certificates, prescriptions) | A block of each page rendered as an image | The same as for photos | Which area of which page changed, for example a figure in a contract | Very low: convert pages to images |
| Text (articles, press releases, papers) | The paragraph | Hash of the normalized paragraph (spaces, formatting, quotes) and SimHash to find the original even if edited | Which paragraphs changed, like a diff | Low |
| Screenshots of news articles | The paragraphs read from the screenshot | OCR and then the text fingerprint | Which sentence or headline was altered in a fake screenshot with a media outlet's logo | Medium: requires OCR |
| Video | Keyframes and blocks within each frame | The image one per frame; for search, video fingerprints such as vPDQ or TMK+PDQF | Which second and which area of the frame changed | High |
| Audio and voice | Segments of a few seconds | Audio fingerprints such as Chromaprint | Which fragment was edited or replaced, useful against cloned voices | High |

The most eye-catching case beyond photos is fake screenshots of articles: they circulate on WhatsApp with made-up headlines and a real outlet's logo. If the outlet registers its stories, anyone can run the screenshot through the verifier and see which sentence was changed.

Video fingerprints (vPDQ, TMK+PDQF) and audio fingerprints (Chromaprint) are evaluated in the same [October 2026 benchmark](https://arxiv.org/pdf/2610.04151).

## Adjustments to the plan

- Change the pitch line: the differentiator is showing the edited area with open verification, not just surviving WhatsApp.
- Name Adobe Content Authenticity as the closest thing and explain the difference before the jury asks.
- Try PDQ in WASM for the global fingerprint at the start; if it doesn't load within 30 minutes, continue with our own pHash.
- Replace the monitor as the first extra with Bitcoin anchoring via OpenTimestamps.
- Highlight that the photo isn't modified: it's an advantage over watermarks.

## Sources

- [Adobe Content Authenticity in public beta](https://blog.adobe.com/en/publish/2025/04/24/adobe-content-authenticity-now-public-beta-helps-creators-secure-attribution)
- [Durable credentials with watermarks (CAI)](https://contentauthenticity.org/blog/digital-watermarking-interoperable-durable-content-credentials)
- [Watermark and fingerprint benchmark, arXiv 2610.04151](https://arxiv.org/pdf/2610.04151)
- [PDQ (Meta ThreatExchange)](https://raw.githubusercontent.com/facebook/ThreatExchange/main/pdq/README.md)
- [ProofMode (Starling Lab)](https://starling.stanford.edu/prototypes/proofmode-authentication/)
- [Numbers Protocol](https://pl.xyz/blog/meet-numbers-protocol-building-authenticity-in-the-age-of-generative-ai)
- [StopNCII, FAQ](https://stopncii.org/faq/)
- [SynthID Detector](https://blog.google/innovation-and-ai/technology/ai/new-updates-to-synthid-detector)
- [The collapse of trust (Poynter, February 2026)](https://www.poynter.org/commentary/2026/the-real-threat-of-ai-is-the-collapse-of-trust-deepfakes/)
