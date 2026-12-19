# ogproof: Technical Design

Written for the SHIP BA hackathon (2026-12-13). Kept as a historical record; the code and [README.md](../../README.md) describe the product as built.

This file merges the research landscape, the algorithm survey by layer and the MVP component deep dive (Andrea Díaz). [proposal.md](proposal.md) is the reference design and prevails where they disagree. The survey in [Algorithms by layer](#algorithms-by-layer) recommended options the MVP did not adopt (PDQ, 16 × 16 tiles, an own transparency log, ORB points at registration); the decisions are in [MVP component design](#mvp-component-design) and proposal.md. Result wording follows proposal.md: "We found no match" instead of "not registered", "Differences detected relative to the reference" instead of "altered", and never "authentic".

## Research landscape

### Conclusion

The idea has a direct competitor: Adobe already signs existing photos and recovers the credential after a platform strips the metadata. Nobody solves three things at once, and that is where ogproof fits: show the area that was edited, verify without trusting a company, and leave the photo's pixels untouched.

Existing tools fall into three families. Signatures in metadata (C2PA) are lost as images circulate. Invisible watermarks (TrustMark, SynthID) survive recompression, but a heavy crop or an AI regeneration erases them, and they modify the image. Perceptual fingerprints (PDQ, pHash) leave the image untouched and are used at scale, for example in StopNCII, but only answer "same photo or not".

The pitch changes accordingly: not "the first to survive WhatsApp" (Adobe does), but "the only one that shows which part changed, with proof anyone can verify without trusting anyone".

### Existing projects

None marks the edited area; the closest is Adobe Content Authenticity.

| Project | What it does | Existing photos | Survives WhatsApp | Marks the edited area | Verification without trusting a company |
| --- | --- | --- | --- | --- | --- |
| [Adobe Content Authenticity](https://blog.adobe.com/en/publish/2025/04/24/adobe-content-authenticity-now-public-beta-helps-creators-secure-attribution) | Free web app in beta: signs up to 50 JPG or PNG per batch with C2PA and recovers stripped credentials | Yes | Yes, with watermark and lookup | No | No, depends on Adobe's repository |
| [Durable credentials (C2PA + TrustMark)](https://contentauthenticity.org/blog/digital-watermarking-interoperable-durable-content-credentials) | Invisible watermark with an identifier to look up the credential on each company's server | Yes | Yes, except heavy crops | No | No |
| [ProofMode (Guardian Project)](https://starling.stanford.edu/prototypes/proofmode-authentication/) | App that signs with OpenPGP at capture and records the hash in Bitcoin with OpenTimestamps | No, only at capture | No, uses exact hash | No | Yes |
| [Numbers Protocol](https://pl.xyz/blog/meet-numbers-protocol-building-authenticity-in-the-age-of-generative-ai) | Capture app that records each photo on a blockchain when taken | No, only at capture | Not described | No | Partial |
| [StopNCII](https://stopncii.org/faq/) | Computes a PDQ fingerprint of intimate images on the device; platforms block matches | Yes | Yes, perceptual fingerprint | No, only blocks | No, central service |
| [SynthID Detector (Google)](https://blog.google/innovation-and-ai/technology/ai/new-updates-to-synthid-detector) | Detects AI watermarks from Google, OpenAI, NVIDIA and others, and reads C2PA | Not applicable | Yes | No | No |

### Base technologies

An open benchmark from October 2026 compared 12 watermarks and 35 fingerprints: no family is enough on its own, and together they cover 69% of altered copies.

| Technology | How it works | Strength | Weakness |
| --- | --- | --- | --- |
| Signature in metadata (C2PA) | Cryptographic signature stored in the file | Strong proof while the file does not change | Platforms strip it; signs with ECDSA or RSA |
| Invisible watermark (TrustMark, SynthID, PixelSeal) | Hides bits in the pixels | All tested survive JPEG quality 75 | A 70% crop leaves TrustMark near random; TrustMark gives false positives on 5.9% to 15.3% of unmarked images; modifies the photo |
| Perceptual fingerprint (PDQ, pHash, DINOv2) | Summarizes visual content in a comparable code | Does not touch the image; PDQ is open source and used at scale | Only "same photo or not"; the best openly licensed one (DINOv2) recognizes 65% of transformed copies |
| Timestamp (OpenTimestamps) | Anchors a hash in Bitcoin | Proof of existence without trusting anyone | With an exact hash, any recompression breaks the match |
| Transparency log | Append-only record with a Merkle tree | Anyone can detect rewritten history | Someone has to operate it; almost never used for images |

### Open gaps

1. **Where it was edited.** Every tool answers "same photo" or "altered"; none points to the area.
2. **Trusting a company.** Durable credentials recover the proof from Adobe's or Digimarc's server. If the company shuts down, changes the rules or is attacked, the proof depends on it.
3. **Modifying the photo to protect it.** Watermarks alter the pixels; the benchmark shows they can shift the ISCC fingerprint of 62% of images.
4. **Cryptography with an expiration date.** C2PA signs with ECDSA or RSA; evidence has to verify in 20 years.

Starling Lab (Stanford) argues that detecting AI is a losing race and the way out is proving the origin of what is real. They call it the "liar's dividend": when everything can be fake, anyone can dismiss a real photo as AI.

### Options considered

| Option | What it adds | Cost at the hackathon | Recommendation |
| --- | --- | --- | --- |
| A. Per-block fingerprints + transparency log + ML-DSA signature | Search without metadata, edited area, open verification, photo untouched | The plan at the time | Core |
| B. PDQ for the global fingerprint | Algorithm proven at scale | Low: there is a WASM version | Yes, if the WASM loads fast; otherwise an own pHash |
| C. Anchor the log root in Bitcoin with OpenTimestamps | Date impossible to forge, without trusting ogproof | Low: one call per batch | First extra |
| D. TrustMark watermark | More robust search when the global fingerprint fails | Medium: Python, modifies the photo | Future work |
| E. Per-block embeddings (DINOv2) | More tolerance to filters and crops | High: model and GPU | Future work |
| F. Firecrawl monitor | Alerts when an altered version appears on a site | Medium | Extra, after C |

Adjustments the research proposed: name Adobe Content Authenticity as the closest project and explain the difference before the jury asks; try PDQ in WASM first and fall back to an own pHash if it does not load within 30 minutes; replace the monitor with OpenTimestamps anchoring as the first extra; highlight that the photo is not modified.

### Use cases

Ordinary people protecting their photos is the main case for the pitch.

| Case | Who | Problem | What ogproof gives |
| --- | --- | --- | --- |
| Personal photos (main) | Anyone who posts photos | Someone edits one with AI and spreads it | Public evidence of which areas differ and that the original existed before |
| Journalism | Media outlets, freelance photographers | Real photos get called "AI" | Evidence the published photo is the registered one, even recompressed |
| Legal evidence and insurance | Lawyers, insurers, forensic experts | Evidence photos manipulated later | Record with an anchored date and detection of later changes |
| Real estate and marketplaces | Sellers, buyers | Listing photos retouched after posting | Check the listing photo is the registered one |
| Human rights documentation | NGOs, defenders | Photos of abuses discredited as fake | Like ProofMode, but for existing photos and with the edited area |
| Artists and creators | Illustrators, photographers | Copies modified without permission | Evidence of what was altered |

For intimate images the fingerprint should not be published carelessly: the benchmark warns that inverting a fingerprint can reveal content. StopNCII handles that case with a private service.

### Beyond images

The same engine (per-part fingerprints, Merkle tree, post-quantum signature) works for other content; only the definition of a "part" and its fingerprint change.

| Content | Part | Fingerprint | Verifier shows | Effort |
| --- | --- | --- | --- | --- |
| PDFs and scanned documents | A block of each rendered page | Same as photos | Which area of which page changed | Very low |
| Text (articles, press releases, papers) | Paragraph | Hash of the normalized paragraph, plus SimHash to find edited originals | Which paragraphs changed | Low |
| Screenshots of news articles | Paragraphs read from the screenshot | OCR, then the text fingerprint | Which sentence or headline was altered | Medium |
| Video | Keyframes and blocks in each frame | Image fingerprint per frame; vPDQ or TMK+PDQF for search | Which second and which area changed | High |
| Audio and voice | Segments of a few seconds | Chromaprint | Which fragment was edited or replaced | High |

Fake screenshots of articles are the most visible case: they circulate with invented headlines and a real outlet's logo. If the outlet registers its stories, the verifier shows which sentence changed. Video and audio fingerprints are evaluated in the same [October 2026 benchmark](https://arxiv.org/pdf/2610.04151).

## Algorithms by layer

### Summary

Three findings changed the design. Per-tile fingerprints only work if the copy is aligned with the original first: a crop of a few pixels shifts the grid and flags everything. Merkle leaves must commit to each tile's feature vector, not an exact hash, because the verifier compares by distance. ML-DSA-44 is preferred over Falcon: FIPS 206 is not published, and C2PA 2.5 (October 2026) already accepts ML-DSA.

Three newer paths were ruled out for the day: Verkle and KZG commitments are not post-quantum (Ethereum abandoned them for that reason), zero-knowledge proofs of editing take minutes to hours per image, and localized watermarks are not production-ready according to a September 2026 benchmark.

| Layer | Recommended for the day | Newer alternative | Why not |
| --- | --- | --- | --- |
| Global fingerprint | PDQ with `pdq-wasm`, 256 bits, threshold 31 | DINOv2 or DINOHash (96 bits, adversarially trained) | Models of hundreds of MB |
| Per-tile fingerprint | Own DCT hash per tile over the normalized image | DINOv2 per-patch embeddings | Same model cost; harder to calibrate |
| Alignment | Normalize size and search for the best offset | ORB keypoints plus homography (opencv.js) | Extra if an hour is left |
| Signature | ML-DSA-44 with `@noble/post-quantum` | FN-DSA (Falcon-512), 666-byte signatures | FIPS 206 not published |
| Commitment | Binary SHA-256 Merkle with RFC 6962 prefixes | Verkle / KZG | Not post-quantum |
| Log | Own SQLite log with signed checkpoints (C2SP format) | Tessera / Rekor v2 with witnesses | Go infrastructure, not a one-day job |
| Time | OpenTimestamps of the checkpoint | RFC 3161 timestamps | Trusted authority; RSA or ECDSA |

```text
REGISTRATION                               VERIFICATION
Original photo (512 px)                    Suspicious image (no metadata)
  -> Global fingerprint (PDQ, 256 bits)      -> Find original (PDQ Hamming <= 31)
  -> Per-tile fingerprints (16x16)           -> Align (offset or ORB + RANSAC)
  -> Merkle tree (SHA-256, RFC 6962)         -> Verify signature, inclusion and timestamp
  -> User signature (ML-DSA-44)              -> Compare tiles
  -> Transparency log (ML-DSA checkpoint + OpenTimestamps) --proofs--^
```

### Layer 1: global fingerprint

Classic perceptual fingerprints reduce the image to something small that keeps its shape. aHash compares each pixel of an 8 × 8 thumbnail with the average; dHash compares each pixel with its neighbor (gradients); pHash applies a DCT and keeps the low frequencies, which survive JPEG. PDQ (Meta, 2019) is an improved pHash: it reduces to 64 × 64 with a careful filter, takes a 16 × 16 DCT and outputs 256 bits plus a quality score that flags images too flat for a reliable fingerprint. Two images match at 31 differing bits or fewer.

Learned fingerprints come from neural networks. Apple's NeuralHash (2021) had published collisions within weeks. Later came Meta's SSCD (CVPR 2022), DINOv2 embeddings, and DINOHash (ICML 2025), which turns DINOv2 into a 96-bit hash trained against adversarial attacks.

| Fingerprint | Size | Detection of transformed copies | Attack resistance | License |
| --- | --- | --- | --- | --- |
| [PDQ](https://raw.githubusercontent.com/facebook/ThreatExchange/main/pdq/README.md) | 256 bits | Baseline | 1% evasion with a realistic budget ([NeurIPS 2024](https://arxiv.org/html/2406.00918v2)) | BSD |
| PhotoDNA | 144 bytes | Baseline | Up to 92% evasion | Closed |
| NeuralHash | 96 bits | Not evaluated | Up to 28% evasion; public collisions | Closed |
| DINOv2 | Vector of 384+ floats | 65.0% ([Oct. 2026 benchmark](https://arxiv.org/pdf/2610.04151)) | Medium | Apache 2.0 |
| [SSCD](https://github.com/facebookresearch/sscd-copy-detection) and ISC21 | Vector of 512 floats | Up to 75.5% | Medium | Non-commercial |
| [DINOHash](https://arxiv.org/html/2503.11195v1) | 96 bits | +12% bit accuracy over previous methods | 62–65% matches under APGD attack, versus 0% for NeuralHash | Weights unconfirmed |

The NeurIPS 2024 study found PDQ the hardest to evade of the three industry algorithms; one successful attack (73%) needed up to 8 million queries.

Recommendation: [`pdq-wasm`](https://app.unpkg.com/pdq-wasm@0.3.9/files/README.md) 0.3.9 (26 KB) on server and browser, rejecting registration when the quality score is very low. A linear scan with Hamming distance takes milliseconds for thousands of records. At large scale, a binary index (FAISS or multi-index hashing) and a stricter threshold are needed, because 31 bits produces false positives across millions of records.

### Layer 2: per-tile fingerprints and localization

The riskiest layer, and the one nobody has solved. Recommendation: an own DCT hash per tile over the normalized image, with alignment before comparing and a threshold calibrated with real photos sent through WhatsApp.

The literature calls this robust hashing for content authentication, with three approaches:

- Per-block hashes: pHash or dHash for each block of a grid. The ogproof plan.
- Semi-fragile schemes: store relationships between DCT coefficients that JPEG preserves, so recompression keeps them and edits break them.
- Per-patch embeddings: DINOv2 outputs a vector per 14 × 14-pixel patch. Much more tolerant to filters, but needs the model and calibration in hundreds of dimensions.

Passive forensics (TruFor, double JPEG compression detectors) estimates a manipulation probability map without the original. It gives no proof but could be a second opinion for unregistered images. Future work.

**Alignment.** Tile 37 of the original is compared with tile 37 of the copy. If the platform only resizes and recompresses, normalizing both images is enough. A light crop shifts the content, every tile holds a different piece, and the whole photo is flagged. Three fixes, from least to most effort:

1. Normalize size and aspect ratio. Covers WhatsApp, Instagram and uncropped screenshots. Mandatory.
2. Offset search: shift the grid a few pixels on each axis and keep the shift with the lowest median distance. Covers small crops without scale change. Minutes of code.
3. Keypoint registration: store about 300 ORB points (position and 32-byte descriptor, about 12 KB per photo) in the signed record; at verification, match them in the copy, estimate a homography with RANSAC and warp the copy into the original's frame. Covers crops, scaling and light rotations. About an hour with opencv.js.

**Calibration.** The per-tile threshold is measured, not guessed. Register about 20 photos, send them through WhatsApp, download them and look at the distance distribution of unchanged tiles; then edit a few and look at the edited tiles. The threshold goes between the two, with margin toward "no changes". Flat tiles (sky, wall) give unstable hashes; detect them by variance and show them as inconclusive, as PDQ does with its quality score.

**Tile size.** Small tiles catch small edits (a number on a sign) but are noisier. Two levels, 8 × 8 and 16 × 16 like a quadtree, combine robustness and precision and fit the Merkle tree. A per-tile pHash (8 × 8 DCT) usually tolerates recompression better than dHash; both should face the same WhatsApp test. Decode once and cut tiles from the in-memory buffer: 256 `sharp` calls per photo are slow.

**Privacy.** 256 published fingerprints amount to a blurry thumbnail, since each tile's low frequencies allow an approximate reconstruction. The NeurIPS 2024 study partially inverted PhotoDNA on faces, without recognizing the person. The standard mitigation is a random salt per leaf (leaf = hash of salt + fingerprint), publishing only the root and the global fingerprint; the owner reveals tile fingerprints to prove an alteration. Acceptable to publish them for the hackathon, but worth stating as a design decision.

### Layer 3: post-quantum signatures

ML-DSA-44 has been a standard since August 2024 (FIPS 204), the chosen library implements it, and C2PA 2.5 accepted it in October 2026. Falcon signatures are four times smaller, but its standard does not exist yet.

Lattice signatures (ML-DSA, Falcon) rest on short-vector problems: fast and medium-sized. Hash-based signatures (SLH-DSA, XMSS, LMS) depend only on SHA-2 or SHAKE, the most conservative assumption, at the cost of large signatures or state.

| Algorithm | Standard | Public key | Signature | Speed in JS (Apple M4) | For ogproof |
| --- | --- | --- | --- | --- | --- |
| ML-DSA-44 | FIPS 204, final | 1,312 B | 2,420 B | Similar to ML-DSA-65 or faster | Signature of each photo |
| ML-DSA-65 | FIPS 204, final | 1,952 B | 3,309 B | 294 signatures/s, 610 verifications/s | If security level 3 is requested |
| Falcon-512 / FN-DSA | FIPS 206 not published (in approval since April 2026) | 897 B | 666 B | 749 signatures/s, 2,160 verifications/s, 14 keys/s | Future |
| SLH-DSA-128s | FIPS 205, final | 32 B | 7,856 B | Signing takes seconds | Log checkpoint signature, as a second family |
| SLH-DSA for few signatures | SP 800-230, draft (April 2026) | Small | Smaller than FIPS 205 | Fast verification | Up to 2^24 signatures per key: works for checkpoints |
| XMSS / LMS | SP 800-208, RFC 8391 / 8554 | Small | 1–3 KB | Fast | Risky: reusing an index breaks security |

Speeds from the [@noble/post-quantum documentation](https://jsr.io/@noble/post-quantum/0.7.1/README.md). FIPS 206 status on the [NIST PQC forum](https://groups.google.com/a/list.nist.gov/g/pqc-forum/c/1HXzjlMUU6Y/m/KNSPqC02BgAJ). ML-DSA support in [C2PA 2.5](https://c2paviewer.com/articles/c2pa-2-5-whats-new).

**Why not Falcon.** It uses floating-point arithmetic and Gaussian sampling that is hard to implement without timing leaks. `@noble/post-quantum` ships round 3 Falcon, not FN-DSA, so a signature made today might not match the final standard.

**Aggregation.** ML-DSA signatures cannot be aggregated the way BLS signatures can. The industry instead signs the root of a Merkle tree over many elements, as in the [Merkle Tree Certificates](https://blog.cloudflare.com/bootstrap-mtc/) Cloudflare and Chrome are testing for post-quantum HTTPS. A log checkpoint does the same for all photos registered up to that moment. This separates two signatures: the user signs the photo's root (who registered it) and the log signs the checkpoint (that it is in the registry). With the user key generated in the browser and never leaving it: "not even we can sign on your behalf".

**Hybrids.** IETF [composite signatures](https://datatracker.ietf.org/doc/draft-ietf-lamps-pq-composite-sigs/) combine ML-DSA with Ed25519 or ECDSA; the signature is valid only if both are. Not needed for the day; an answer if ML-DSA breaks.

| Language | Library | Status |
| --- | --- | --- |
| TypeScript | [@noble/post-quantum](https://jsr.io/@noble/post-quantum/0.7.1/README.md) 0.7.1 | ML-DSA, SLH-DSA, round 3 Falcon. No independent audit; no constant-time guarantee |
| Rust | [ml-dsa](https://docs.rs/crate/ml-dsa/latest) 0.1.3 (RustCrypto) | Released December 9, 2026, unaudited |
| Rust | [fips204](https://docs.rs/crate/fips204/latest) and [slh-dsa](https://docs.rs/slh-dsa) | Pure Rust alternatives; compile to WASM |
| C with bindings | liboqs (Open Quantum Safe) | The most complete and widely used in research |

### Layer 4: commitment

A binary SHA-256 Merkle tree is the right option: the alternatives with smaller proofs rely on elliptic curves, which a quantum computer breaks.

Each leaf is the hash of a tile and each node the hash of its two children, up to a 32-byte root. An inclusion proof is the sibling hashes on the path: with 256 tiles, 8 hashes or 256 bytes. This allows revealing only some tiles (for example the edited area) and proving they belong to the record.

Two details prevent known attacks: domain separation as in RFC 6962 (leaf = SHA-256(0x00 ‖ data), node = SHA-256(0x01 ‖ left ‖ right)), so an internal node cannot pass as a leaf; and a leaf that includes the tile index, the grid size and the normalized dimensions, so tiles cannot be reordered. The leaf commits to the tile's full perceptual fingerprint (64 bits), not a hash of the pixels; the verifier checks the fingerprint against the signed root before computing distances.

| Structure | Proof size | Assumption | Post-quantum | Status |
| --- | --- | --- | --- | --- |
| Binary SHA-256 Merkle | 32 B × log2(n) | Hash functions only | Yes | Standard (CT, Sigstore, Bitcoin) |
| Verkle (KZG) | \~48 B per element, nearly constant | Pairing-friendly curves | No | Ethereum abandoned it ([EIP-7864](https://eips.ethereum.org/EIPS/eip-7864)) |
| RSA accumulator | Constant | Groups of unknown order | No | Requires trusted setup |
| Lattice-based vector commitments | Variable | Lattices | Yes | Research |

Ethereum planned Verkle trees for years and in EIP-7864 chose a hash-based binary tree because Verkle "relies on elliptic curves that are not post-quantum secure". With 2^24 elements, a binary proof is about 768 bytes.

SHA-256 is in WebCrypto and `@noble/hashes`. BLAKE3 is faster but irrelevant at this scale. Poseidon matters only for future zero-knowledge circuits. A 256-bit hash keeps about 128 bits of security against Grover's algorithm.

### Layer 5: transparency logs

A transparency log is an append-only list organized as a Merkle tree. It periodically publishes a signed checkpoint (tree size and root). An inclusion proof shows an entry is in the tree; a consistency proof shows today's tree contains yesterday's unchanged.

Certificate Transparency (RFC 6962, 2013; version 2 in RFC 9162) introduced the pattern; Google implemented it in Trillian, a gRPC server with a database. Tiled logs store the tree as fixed-size static files served from a CDN: Let's Encrypt's Sunlight (2024), Google's Tessera, and Sigstore's [Rekor v2](https://blog.sigstore.dev/rekor-v2-ga/) (October 2025). Rekor v2 removed the search index from the log, because search is not part of the proof, and moved timestamps to a separate service. ogproof follows the same split: search can fail by omission but cannot invent a match, because the signature and inclusion are what get verified.

A malicious log could show different histories to different people (split view). Witnesses receive each checkpoint, check consistency with the previous one and co-sign it ([C2SP tlog-cosignature](https://www.github.com/C2SP/C2SP/blob/main/tlog-cosignature.md)); requiring, say, two co-signatures stops the log from lying unnoticed. Bitcoin anchoring plays a similar role and is easier to demo.

The one-day version: an `entries` table in SQLite, a function for the root and proofs, and three routes: `GET /checkpoint`, `GET /proof/inclusion/:index` and `GET /proof/consistency/:old/:new`. The checkpoint is signed with ML-DSA on the server, a post-quantum variant of the C2SP *tlog-checkpoint* format (which uses Ed25519). About 150 lines of TypeScript.

### Layer 6: timestamping

The survey recommended timestamping each log checkpoint rather than each photo: one timestamp covers every photo registered up to that point.

An RFC 3161 timestamp is issued by an authority that signs "I saw this hash at this time". It is the legal standard and the one C2PA uses, but requires trusting the authority, which signs with RSA or ECDSA. OpenTimestamps aggregates hashes into a Merkle tree and puts the root in a Bitcoin transaction. The proof is a hash path from the data to a block header: it depends only on SHA-256 and accumulated work, so it stays valid after quantum computers break Bitcoin's ECDSA signatures.

The calendar returns a "pending" proof immediately; confirmation takes from minutes to a few hours. The UI marks timestamps as "pending" or "confirmed in block N", and a checkpoint is timestamped early in the day so a confirmed proof exists by the afternoon.

Library: [@lacrypta/typescript-opentimestamps](https://github.com/lacrypta/typescript-opentimestamps) (La Crypta, Buenos Aires), with `submit`, `upgrade` and `verify`; only dependency `@noble/hashes`; LGPL-3.0, acceptable for a hackathon project.

### Alternative: localized watermarks

Global watermarks (Adobe's TrustMark, Meta's PixelSeal and Video Seal, Google's SynthID, Berkeley's StegaStamp) hide a message across the whole image. Localized ones show where the mark breaks: EditGuard (CVPR 2024) embeds a fragile mark for edits and a robust one for copyright; OmniGuard (CVPR 2025) improves on it; Watermark Anything (WAM, Meta) hides several messages in different regions and locates each; MaskWM is the most recent.

The [local watermark benchmark](https://arxiv.org/pdf/2609.16832) tested five methods against 55 transformations. MaskWM localized best (IoU 0.90 without attacks) but degrades the image the most. AI inpainting can leave the mark near random even outside the edited area, because those models regenerate the whole image: the edits ogproof targets are the ones that erase these marks. Google's [SynthID-Image paper](https://arxiv.org/abs/2510.09263) (October 2025) covers more than ten billion images, but the detector remains Google's and answers with a probability.

Watermarks and fingerprints fail on different copies (69% combined coverage in the October 2026 benchmark). A watermark could be an optional future search path; ogproof's advantage is not touching the photo.

### Alternative: zero-knowledge proofs of editing

A camera signs the original; someone crops it or lowers the brightness and publishes the edited version with a proof that it derives from a signed photo through allowed edits only. The verifier checks it in milliseconds without seeing the original. It answers C2PA's problem that any edit breaks the signature, but generating proofs takes minutes to hours per image.

| System | Year | What it proves | Proof generation | Verification |
| --- | --- | --- | --- | --- |
| [ZK-JPEG](https://eprint.iacr.org/2026/2039.pdf) | 2026 | JPEG compression (and edits) from a committed original | \~280–380 s for 2.2 MP; \~25 min for 10 MP | Interactive, not succinct |
| [VerITAS](https://eprint.iacr.org/2024/1066) (Stanford, Boneh) | 2024 | Edits on a photo with a C2PA-style signature | 3 to 13 min for 30 MP (US$0.13–0.54 on AWS) | Under 1 s |
| [ZK-IMG](https://ar5iv.labs.arxiv.org/html/2211.04775) | 2022 | Crop, scale, rotation, brightness, blur and others | 7.5 to 82 s in HD without hiding the original; up to \~617 s and 102 GB of RAM hiding it | 5–10 ms |
| PhotoProof | 2016 | Allowed edits, first proposal | 306 s for a 128×128 image | 500 ms |

ZK-JPEG is the first to prove a lossy compression, which is what WhatsApp does, but the recompressing platform would have to generate the proof. ogproof needs no one's cooperation because it compares fingerprints afterwards. Several of these systems use elliptic-curve proofs (KZG), which are not post-quantum; hash-based STARKs are.

### Attacks and risks

| Attack | What the attacker achieves | ogproof's answer |
| --- | --- | --- |
| Evade the global fingerprint | Search does not find the original | The result is "We found no match", never "authentic". PDQ holds up: 1% evasion with a realistic budget |
| Fingerprint collision | An unrelated image matches a registered photo, as with NeuralHash | Tiles are compared after the global match; if almost all differ, the image is reported as unrelated |
| Register someone else's or an already edited photo first | Appear as the owner of the "original" | Stated limit: ogproof shows changes after registration, not authorship. The Bitcoin timestamp shows who registered first |
| Invert the fingerprints | Reconstruct a blurry version of the photo | Salted leaves and selective disclosure |
| Log that shows different histories | Hide or rewrite records | Consistency proofs, witnesses and Bitcoin anchoring |
| Key theft or loss | Sign on someone else's behalf or lose the identity | Key generated and stored on the device; rotation recorded in the log as future work |
| False positives | Flag areas that were only recompressed | Threshold calibrated with real photos; flat tiles shown as inconclusive |

`@noble/post-quantum` has no independent audit and no constant-time guarantee: fine for a hackathon, but production needs an audited implementation or liboqs.

## MVP component design

### Overview

At registration the browser computes a fingerprint of each area of the image, signs the fingerprints with a post-quantum key only the user holds, and seals the result in Bitcoin. Everything ends up in a small self-verifying file, the manifest. Anyone can later upload a copy; ogproof finds the similar manifest, checks the signature and the timestamp, and compares area by area. The server only helps find manifests: if it lied, the signature or the timestamp would not check out. The short summary is in [proposal.md](proposal.md) and the diagram in [mvp-diagram.excalidraw](mvp-diagram.excalidraw).

What ogproof proves is narrow: this image matches one registered by this key before this date, and these areas differ since then. It does not prove the photo was not edited before registration, and says nothing about images never registered.

```text
REGISTER (browser)                            VERIFY (browser)
photo -> normalize 512x512                    copy -> normalize 512x512
      -> global hash + 64 per-tile hashes          -> global hash -> search index
      -> Merkle tree -> root                       -> check signature, root and timestamp
      -> ML-DSA-44 signature of the root           -> align and compare tiles
      -> JSON manifest                             -> result: no differences / flagged areas / no match
      -> OpenTimestamps timestamp
      -> upload to index + download copy
```

| Piece | Question it answers | If it is missing |
| --- | --- | --- |
| Per-tile fingerprints | Which area changed? | Only "same or different", like an ordinary hash |
| Global fingerprint | What is the original of this copy? | The manifest must be at hand |
| Merkle tree | Is this tile part of the record, without seeing the rest? | Nothing today; later no privacy or scale |
| ML-DSA-44 signature | Who registered it? | Anyone can fabricate a manifest |
| Manifest | Where is the proof? | The proof depends on the server |
| OpenTimestamps | Since when has it existed? | Someone else's photo can be registered with a fake date |
| Index | How is the manifest found? | Only whoever received the manifest can verify |
| Verifier | What can be claimed? | It claims too much ("authentic") |

### 1. Per-tile perceptual fingerprints

A SHA-256 of the file changes completely after recompression. A perceptual fingerprint describes where the image gets lighter and darker and survives recompression, resizing and metadata loss. Per tile, it also says where the image changed, which Adobe Content Credentials does not show.

**Normalize.** Decode, apply EXIF orientation, convert to grayscale, bring to 512 × 512. Phones store many photos rotated with a tag, and WhatsApp applies the rotation and strips the tag; without rotating at registration, original and copy end up rotated relative to each other. In the browser: `createImageBitmap(file, { imageOrientation: "from-image" })`. Downscaling must be deterministic: Chrome, Safari and Firefox downscale differently with canvas, and a single jump from 4000 px to 512 aliases. Read the canvas pixels at full size and downscale in plain JavaScript by area averaging, which gives the same result everywhere.

**Tiles.** An 8 × 8 grid gives 64 tiles of 64 × 64 pixels, more stable under recompression than 16 × 16. A very small edit (a number on a sign) may not change a whole tile.

**dHash.** Each tile is reduced to 9 × 8 pixels and each pixel compared with its right neighbor: brighter is 1, otherwise 0. Eight comparisons by eight rows gives 64 bits. dHash measures gradients, so a global brightness change barely moves it. The global fingerprint is the same 64-bit dHash over the whole image; it localizes nothing and is used to find the original.

```ts
// Per-tile dHash from a normalized 512x512 grayscale buffer (1 byte per pixel)
const SIZE = 512;
const GRID = 8;
const TILE = SIZE / GRID; // 64 px

function tileDHash(gray: Uint8Array, row: number, col: number): bigint {
  const small = areaResize(gray, SIZE, col * TILE, row * TILE, TILE, TILE, 9, 8);
  let bits = 0n;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      bits = (bits << 1n) | (small[y * 9 + x] > small[y * 9 + x + 1] ? 1n : 0n);
    }
  }
  return bits;
}
```

**Compare.** Hamming distance, 0 to 64. An intact tile after WhatsApp usually stays between 0 and 6; a replaced tile tends toward 32, which is chance. Starting thresholds: 12 per tile, 10 global (to be measured, per proposal.md).

**Flat tiles.** In sky or walls, JPEG noise decides the comparison and bits flip at random. Registration stores each tile's variance; very low variance is shown in gray as inconclusive.

**Alignment.** The verifier tries shifts of up to ±8 pixels on the copy and keeps the lowest median distance; the original is not touched. ORB keypoints and homography with opencv.js (scale and rotation) are an extra.

**Why.** dHash is the simplest to write and debug in an afternoon; pHash (DCT per tile) usually tolerates recompression better and is plan B. Global dHash avoids integrating an untested PDQ WASM. Learned fingerprints (DINOv2, DINOHash) need a model of hundreds of MB.

**Open decisions.** Measure the threshold with the original, the WhatsApp copy and the edited copy; if healthy tiles often exceed 10, switch to pHash. Binary or graded display (intensity proportional to distance): graded is more honest and reads better in the demo.

### 2. Merkle tree

Not essential for the MVP: since the manifest carries all fingerprints, signing a hash of the full list would be enough. It is built from the start for three later uses: selective disclosure (publish the root, reveal some tiles with their sibling path; 64 tile fingerprints amount to a very blurry thumbnail), scaling to video, PDFs and long documents with thousands of pieces, and compatibility with transparency logs and OpenTimestamps.

With 64 leaves the tree has 6 levels; a tile proof is 6 hashes (192 bytes). RFC 6962 prefixes give domain separation, and each leaf includes the tile index so tiles cannot be reordered. The leaf commits to the tile's perceptual fingerprint, not the pixels (see [Layer 4](#layer-4-commitment)).

```ts
import { sha256 } from "@noble/hashes/sha2.js";

// RFC 6962 domain separation: 0x00 for leaves, 0x01 for interior nodes
function leafHash(index: number, tileHash: Uint8Array, flat: boolean): Uint8Array {
  const data = new Uint8Array(1 + 2 + 8 + 1);
  data[0] = 0x00;
  data[1] = index >> 8;
  data[2] = index & 0xff;
  data.set(tileHash, 3);
  data[11] = flat ? 1 : 0;
  return sha256(data);
}

function nodeHash(left: Uint8Array, right: Uint8Array): Uint8Array {
  const data = new Uint8Array(1 + 32 + 32);
  data[0] = 0x01;
  data.set(left, 1);
  data.set(right, 33);
  return sha256(data);
}
```

**Open decision.** A salt per leaf would let the public manifest carry only the root, with fingerprints revealed when the owner proves an alteration. Not for the day, since it complicates verification from the index; stated as a privacy decision.

### 3. ML-DSA-44 keys

The signature answers which key registered the photo. The key is generated in the browser and never seen by ogproof. Rationale for ML-DSA-44 over Falcon and SLH-DSA (about 8 KB, seconds to sign) is in [Layer 3](#layer-3-post-quantum-signatures).

On first registration the browser generates a 32-byte seed and derives the key pair; only the seed is stored, in IndexedDB. What gets signed is the Merkle root plus a header (see the manifest below). The public key is 1,312 bytes and the signature 2,420. The UI shows a short fingerprint of the public key (for example, the first 8 bytes of its SHA-256 in hex), like SSH key fingerprints.

```ts
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { randomBytes } from "@noble/post-quantum/utils.js";

// First run: create a 32-byte seed and keep only the seed (keys are derivable from it)
const seed = randomBytes(32);
const { publicKey, secretKey } = ml_dsa44.keygen(seed);

// Sign the message (argument order: message, secretKey)
const signature = ml_dsa44.sign(message, secretKey);

// Verify anywhere (argument order: signature, message, publicKey)
const ok = ml_dsa44.verify(signature, message, publicKey);
```

**Limits.** A key is not an identity: linking it to a person or outlet (a domain, a verified profile) is future work. Clearing browser data loses the key; registered photos still verify, but signing continues under a new identity. The app must offer exporting the seed as a backup file.

**Open decision.** Seed in plain text in IndexedDB for the demo; encrypting it with a passkey is the next step.

### 4. Manifest format

The manifest is the proof; the index and the website are convenience. It must verify with only the file and the image, without a server, years later, so it carries everything needed and describes exactly how the fingerprints were computed.

It is JSON with parameters, fingerprints and proof (root, public key, signature). The OpenTimestamps proof goes in a separate file or a field outside the signed content, because it is computed over the signed manifest.

```json
{
  "format": "ogproof/v1",
  "params": {
    "size": 512,
    "grid": 8,
    "tileHash": "dhash-9x8",
    "globalHash": "dhash-9x8",
    "resize": "area-average",
    "orientation": "exif-applied",
    "merkle": "rfc6962-sha256"
  },
  "globalHash": "c3a1f0e29b7d4410",
  "tiles": [
    { "h": "8f1e00c3a5b27791", "flat": false }
  ],
  "merkleRoot": "base64...",
  "publicKey": "base64...",
  "signature": "base64...",
  "claimedAt": "2026-12-13T15:30:00Z"
}
```

Signing only the root would let someone change the parameters (for example, claim a 16 × 16 grid) without breaking the signature. The signed message is:

```text
message = "ogproof/v1" ‖ SHA-256(canonical params ‖ globalHash) ‖ merkleRoot
```

Parameters are serialized canonically (JSON with sorted keys and no whitespace, per RFC 8785). `claimedAt` is the browser's date and is not trusted; the Bitcoin timestamp is the date that counts.

JSON can be read, debugged and dragged into the website without tools. CBOR (as in C2PA) would be smaller, but the manifest is about 6 KB. The `ogproof/v1` version allows switching from dHash to PDQ later without breaking old manifests.

**Open decision.** A thumbnail in the manifest would help the verifier UI but breaks the rule that the photo never leaves the device. Not included; the box is drawn over the copy.

### 5. OpenTimestamps

The timestamp answers when. Without it, someone could register another person's photo and claim it was theirs all along, or fabricate a manifest with a fake date.

The SHA-256 of the signed manifest is sent to the OpenTimestamps calendars, which aggregate hashes into a Merkle tree and put the root in a Bitcoin transaction. The immediate response is a pending `.ots` file. One to several hours later, an upgrade fetches the full path from the hash to the block header; from then on the proof is self-contained and verifiable against a block header from any node or explorer. It is free, needs no wallet, and is pure SHA-256. Library and the RFC 3161 comparison are in [Layer 6](#layer-6-timestamping); Ethereum or Arweave would confirm faster but need wallets and payments.

**Demo risks.** CORS: if the calendars reject browser requests, `submit` goes through a server function that only forwards the hash; test it in the first hour. Wait: register the demo photos early so a confirmed timestamp exists by the afternoon, showing "pending" on the live registration and "confirmed in block N" on the morning one.

**Open decision.** The upgrade can run in the user's browser on reopening or in the index in the background (safe, since it only adds verifiable steps). The index is recommended, because the user may never come back.

### 6. Index and search

Whoever receives a photo through WhatsApp does not have the manifest. The index stores manifests and finds them by global fingerprint. It makes the product usable but is not part of the proof.

At registration the browser uploads the manifest; the server checks the signature before storing it (to avoid junk, not as proof) and indexes it by global fingerprint. At verification the browser sends only the copy's 64-bit global fingerprint and gets the closest manifests by Hamming distance. A linear scan suffices for thousands of records.

```text
POST /manifests          body: manifest JSON       -> 201 | 400 (bad signature)
GET  /search?g=<hex64>   -> [{ manifest, distance }] (top 5, distance <= 10)
POST /ots/upgrade        (background job, upgrades pending stamps)
```

A lying index can hide a manifest (the verifier reports no match; the user still has the downloaded copy) or return a wrong or fake one (the signature, timestamp or tile comparison fails). It cannot fabricate a proof that checks out. IPFS was ruled out because someone has to pin the files, which is a server again; a blockchain needs payments and wallets. The Bitcoin timestamp already makes the only thing that must be public and immutable, the date, public and immutable.

**Open decisions.** SQLite on an own server, or a managed service (Supabase, Vercel KV) if deployed on Vercel. The global fingerprint is sent in the clear for now; query privacy is future work.

### 7. Verifier

The rule: never say "authentic". ogproof can only say "matches a record" and "these areas differ".

The verifier runs four checks independent of the server: the ML-DSA signature against the manifest's public key, the Merkle root recomputed from the fingerprints, the OpenTimestamps proof against a Bitcoin block, and the tile comparison after alignment.

| State | When | Message |
| --- | --- | --- |
| No match | No manifest at global distance ≤ 10 | "We didn't find a record of this image. That doesn't tell you whether it's real or fake." |
| Invalid manifest | Signature or root fails | "There's a similar record, but its signature isn't valid. Don't trust it." |
| No differences detected | Everything valid and no tile exceeds the threshold | "Matches an image registered by key a1b2… before block N (date). We didn't detect changes." |
| Differences detected | Everything valid and one or more tiles exceed the threshold | "Differences detected relative to the reference" + box over the areas |
| Timestamp pending | Valid signature, timestamp not yet confirmed | Same as above, with "date not yet confirmed in Bitcoin" |

Flat tiles are gray (inconclusive). The box is drawn over the copy; contiguous flagged tiles merge into one box. The verifier accepts dragging in a local manifest, which does not touch the server: "ogproof is turned off and the proof still works".

A green check is read as "this is true", yet a registered photo can still mislead (registered after an edit, or out of context). The messages state what was proven and nothing more.

**Open decision.** A collapsible panel with technical detail (per-tile distances, block number, key fingerprint). Recommended.

### Limits

ogproof does not prove the photo was not edited before registration, nor that it shows something true. It does not cover images never registered. Heavy crops, rotations or mirroring can produce false flags until keypoint alignment exists. Per-tile fingerprints leak a very blurry version of the image, addressed by salted leaves. A key is not an identity.

## Sources

- [Adobe Content Authenticity in public beta](https://blog.adobe.com/en/publish/2025/04/24/adobe-content-authenticity-now-public-beta-helps-creators-secure-attribution)
- [Durable credentials with watermarks (CAI)](https://contentauthenticity.org/blog/digital-watermarking-interoperable-durable-content-credentials)
- [Benchmark of watermarks and fingerprints as soft bindings, arXiv 2610.04151 (October 2026)](https://arxiv.org/pdf/2610.04151)
- [PDQ (Meta ThreatExchange)](https://raw.githubusercontent.com/facebook/ThreatExchange/main/pdq/README.md)
- [ProofMode (Starling Lab)](https://starling.stanford.edu/prototypes/proofmode-authentication/)
- [Numbers Protocol](https://pl.xyz/blog/meet-numbers-protocol-building-authenticity-in-the-age-of-generative-ai)
- [StopNCII, FAQ](https://stopncii.org/faq/)
- [SynthID Detector](https://blog.google/innovation-and-ai/technology/ai/new-updates-to-synthid-detector)
- [The collapse of trust (Poynter, February 2026)](https://www.poynter.org/commentary/2026/the-real-threat-of-ai-is-the-collapse-of-trust-deepfakes/)
- [Robustness of PDQ, PhotoDNA and NeuralHash to evasion and inversion (NeurIPS 2024)](https://arxiv.org/html/2406.00918v2)
- [DINOHash (ICML 2025)](https://arxiv.org/html/2503.11195v1)
- [SSCD, copy detection descriptor (Meta)](https://github.com/facebookresearch/sscd-copy-detection)
- [pdq-wasm 0.3.9](https://app.unpkg.com/pdq-wasm@0.3.9/files/README.md)
- [@noble/post-quantum 0.7.1](https://jsr.io/@noble/post-quantum/0.7.1/README.md)
- [FIPS 206 status (NIST PQC forum)](https://groups.google.com/a/list.nist.gov/g/pqc-forum/c/1HXzjlMUU6Y/m/KNSPqC02BgAJ)
- [SP 800-230 draft: SLH-DSA for few signatures (NIST, April 2026)](https://www.nist.gov/news-events/news/2026/04/nist-releases-initial-public-draft-ipd-sp-800-230-additional-slh-dsa)
- [What's new in C2PA 2.5](https://c2paviewer.com/articles/c2pa-2-5-whats-new)
- [Post-quantum composite signatures (IETF)](https://datatracker.ietf.org/doc/draft-ietf-lamps-pq-composite-sigs/)
- [RustCrypto ml-dsa crate](https://docs.rs/crate/ml-dsa/latest)
- [Merkle Tree Certificates (Cloudflare)](https://blog.cloudflare.com/bootstrap-mtc/)
- [EIP-7864: binary tree instead of Verkle](https://eips.ethereum.org/EIPS/eip-7864)
- [Rekor v2 GA (Sigstore)](https://blog.sigstore.dev/rekor-v2-ga/)
- [C2SP tlog-cosignature](https://www.github.com/C2SP/C2SP/blob/main/tlog-cosignature.md)
- [typescript-opentimestamps (La Crypta)](https://github.com/lacrypta/typescript-opentimestamps)
- [Local watermark benchmark, arXiv 2609.16832](https://arxiv.org/pdf/2609.16832)
- [SynthID-Image (Google, 2025)](https://arxiv.org/abs/2510.09263)
- [VerITAS (ePrint 2024/1066)](https://eprint.iacr.org/2024/1066)
- [ZK-IMG (arXiv 2211.04775)](https://ar5iv.labs.arxiv.org/html/2211.04775)
- [ZK-JPEG (ePrint 2026/2039)](https://eprint.iacr.org/2026/2039.pdf)
