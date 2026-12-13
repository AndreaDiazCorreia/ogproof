# ogproof: Algorithm Choices by Layer

Dec 13, 2026 · @Andrea Díaz

## Conclusion

The current plan chooses well in almost every layer, and the new things I found change the design in three points. First, per-tile fingerprints only work if the suspicious image is **aligned** with the original before comparing: a crop of a few pixels shifts the whole grid and marks everything red. Second, the Merkle tree leaves have to commit to each tile's **feature vector**, not an exact hash, because the verifier compares by distance. Third, it's better to sign with ML-DSA-44 rather than Falcon: Falcon's standard (FIPS 206) hasn't come out yet, and C2PA 2.5 (October 2026) already accepts ML-DSA, so ogproof stays aligned with the industry.

Three "newer" paths are best ruled out for today, and each one serves as an answer for the jury. Verkle and KZG commitments are not post-quantum, and Ethereum abandoned them for that reason. Zero-knowledge proofs of editing take minutes to hours per image. Localized watermarks, according to a September 2026 benchmark, are not yet ready for production.

| Layer | For today | Newer alternative | Why not today |
| --- | --- | --- | --- |
| Global fingerprint (find the original) | PDQ with `pdq-wasm`, 256 bits, threshold 31 | DINOv2 or DINOHash (96 bits, trained against attacks) | They require a model of hundreds of MB |
| Per-tile fingerprint (edited area) | Our own DCT hash per tile over the normalized image | DINOv2 per-patch embeddings | Same model cost; harder to calibrate |
| Alignment | Normalize size and search for the best offset | ORB keypoints plus homography (opencv.js) | Fits as an extra if an hour is left over |
| Signature | ML-DSA-44 with `@noble/post-quantum` | FN-DSA (Falcon-512), 666-byte signatures | FIPS 206 not published |
| Commitment | Binary SHA-256 Merkle with RFC 6962 prefixes | Verkle / KZG | Not post-quantum |
| Log | Our own SQLite log with signed checkpoints (C2SP format) | Tessera / Rekor v2 with witnesses | It's Go infrastructure, not a one-day job |
| Time | OpenTimestamps of the checkpoint | RFC 3161 timestamps | Require trusting an authority and sign with RSA or ECDSA |

## The pipeline with each layer's algorithm

```text
REGISTRATION                               VERIFICATION
Original photo (sharp, 512 px)             Suspicious image (no metadata)
  -> Global fingerprint (PDQ, 256 bits)      -> Find original (PDQ Hamming <= 31)
  -> Per-tile fingerprints (16x16)           -> Align (offset or ORB + RANSAC)
  -> Merkle tree (SHA-256, RFC 6962)         -> Verify signature, inclusion and timestamp
  -> User signature (ML-DSA-44)              -> Compare tiles (red / gray)
  -> Transparency log (ML-DSA checkpoint + OpenTimestamps) --proofs--^
```

Registration ends in the log; verification goes back to it to get the original fingerprint, the signature and the inclusion proof, and only then compares tiles.

## Layer 1: global fingerprint to find the original

PDQ is still the best option for today: it's open, weighs 26 KB in WASM, holds up well against realistic attacks and is already used at scale in StopNCII. Learned fingerprints detect more transformed copies, but require loading a large model.

Classic perceptual fingerprints reduce the image to something very small and keep only its "shape". aHash compares each pixel of an 8×8 thumbnail with the average; dHash compares each pixel with its neighbor (stores gradients); pHash applies a DCT transform and keeps the low frequencies, which are the ones that survive JPEG compression. PDQ, from Meta (2019), is an improved pHash: it reduces to 64×64 with a careful filter, takes a 16×16 DCT and produces 256 bits plus a **quality score**, which warns when the image is too flat to give a reliable fingerprint. Two images match if they differ in 31 bits or fewer.

The newer family is learned fingerprints, which come out of a neural network. Apple's NeuralHash (2021) is the example of what can go wrong: within weeks collisions were published, that is, different images with the same fingerprint. Then came Meta's SSCD (CVPR 2022), trained specifically to detect copies, DINOv2 embeddings, and DINOHash (ICML 2025), which turns DINOv2 into a 96-bit hash and trains it against adversarial attacks.

| Fingerprint | Size | Detection of transformed copies | Attack resistance | License |
| --- | --- | --- | --- | --- |
| [PDQ](https://raw.githubusercontent.com/facebook/ThreatExchange/main/pdq/README.md) | 256 bits | Baseline | 1% evasion with a realistic budget ([NeurIPS 2024](https://arxiv.org/html/2406.00918v2)) | BSD |
| PhotoDNA | 144 bytes | Baseline | Up to 92% evasion | Closed |
| NeuralHash | 96 bits | Not evaluated | Up to 28% evasion; public collisions | Closed |
| DINOv2 | Vector of 384+ floats | 65.0% ([Oct. 2026 benchmark](https://arxiv.org/pdf/2610.04151)) | Medium | Apache 2.0 |
| [SSCD](https://github.com/facebookresearch/sscd-copy-detection) and ISC21 | Vector of 512 floats | Up to 75.5% | Medium | Non-commercial |
| [DINOHash](https://arxiv.org/html/2503.11195v1) | 96 bits | +12% bit accuracy over previous methods | 62–65% matches under APGD attack, versus 0% for NeuralHash | Weights unconfirmed |

A fact not in the earlier research: the NeurIPS 2024 study found that PDQ is the hardest to evade of the three algorithms used in industry. One attack that did succeed (73%) needed up to 8 million queries.

**Recommendation.** Use [`pdq-wasm`](https://app.unpkg.com/pdq-wasm@0.3.9/files/README.md) 0.3.9 on the server and in the browser. To find the original it's enough to scan all records and compute the Hamming distance: with thousands of photos it takes milliseconds. At large scale a binary index (FAISS or *multi-index hashing*) and a stricter threshold are used, because with millions of records 31 bits produces false positives.

```ts
import sharp from "sharp";
import { PDQ } from "pdq-wasm";

await PDQ.init();

// Decode to raw grayscale so the buffer matches PDQ's expected layout (1 byte per pixel)
async function globalHash(path: string) {
  const { data, info } = await sharp(path)
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { hash, quality } = PDQ.hash({
    data: new Uint8Array(data),
    width: info.width,
    height: info.height,
    channels: 1,
  });
  return { hash, quality }; // reject registration when quality is very low (flat images)
}
```

## Layer 2: per-tile fingerprints and localization of the edited area

This is the layer nobody has solved and the riskiest one for the demo. The recommendation is our own DCT hash per tile, over the normalized image, with an alignment step before comparing and a threshold calibrated with real photos sent through WhatsApp.

### What exists today

The literature calls this **robust hashing for content authentication**, and there are three approaches. The first is per-block hashes: the image is split into a grid and a pHash or dHash is computed for each block; that's what we're planning. The second is semi-fragile schemes, which store relationships between DCT coefficients that JPEG preserves (for example, "this coefficient is larger than that one"), so recompression doesn't break them but an edit does. The third is per-patch embeddings from a network like DINOv2, which outputs a vector for each 14×14-pixel patch: it's much more tolerant to filters, but you have to load the model and calibrate distances in a space of hundreds of dimensions.

Separately there's **passive forensics** (TruFor, double JPEG compression detectors), which estimates a manipulation probability map without having the original. It doesn't give proof, but it serves as a second opinion for images that were never registered. For ogproof it's future work.

### The real problem: alignment

A per-tile hash compares tile 37 of the original with tile 37 of the copy. If WhatsApp only resizes and recompresses, normalizing both images to the same size (for example 512 px wide) is enough. But a light crop shifts all the content a few pixels, each tile ends up containing a different piece, and the demo marks the whole photo red. There are three solutions, from least to most effort.

1. Normalize size and aspect ratio. Covers WhatsApp, Instagram and screenshots without cropping. It's mandatory.
2. Search for the best offset: try shifting the grid by a few pixels on each axis and keep the one that minimizes the median distance. Covers small crops without scale change. It costs a few minutes of code.
3. Image registration with keypoints: at registration, store about 300 ORB points (position and 32-byte descriptor, about 12 KB per photo) inside the signed record. At verification, those points are found in the copy, the transformation is estimated with RANSAC (homography) and the copy is "straightened" to the original's frame before comparing tiles. Covers crops, scaling and light rotations. With opencv.js in the browser it's about an hour of work, and it's the best extra for the demo.

### Calibration and doubtful tiles

The per-tile threshold can't be guessed: it has to be measured. Register about 20 photos, send them through WhatsApp, download them and look at the distance distribution of unchanged tiles. Then edit a few and look at that of the edited tiles. The threshold goes in the middle, with margin toward the "no changes" side. Flat tiles (sky, wall) give unstable hashes because they have almost no texture: it's best to detect them by their variance and show them in gray as "inconclusive" instead of red. PDQ does the same with its quality score.

Tile size is a trade-off. Small tiles detect small edits (a changed number on a sign) but are noisier. A good way out is to use two levels, an 8×8 grid and a 16×16 one, like a *quadtree*: the coarse level gives robustness and the fine one precision, and it fits naturally with the Merkle tree.

```ts
import sharp from "sharp";

const SIZE = 512;   // normalized width and height
const GRID = 16;    // 16x16 tiles of 32x32 px

// Per-tile dHash: 8x8 = 64 bits from horizontal gradients of a 9x8 thumbnail
async function tileHashes(path: string): Promise<bigint[]> {
  const base = sharp(path).grayscale().resize(SIZE, SIZE, { fit: "fill" });
  const tile = SIZE / GRID;
  const out: bigint[] = [];
  for (let row = 0; row < GRID; row++) {
    for (let col = 0; col < GRID; col++) {
      const px = await base.clone()
        .extract({ left: col * tile, top: row * tile, width: tile, height: tile })
        .resize(9, 8, { fit: "fill" })
        .raw()
        .toBuffer();
      let bits = 0n;
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          bits = (bits << 1n) | (px[y * 9 + x] > px[y * 9 + x + 1] ? 1n : 0n);
        }
      }
      out.push(bits);
    }
  }
  return out;
}
```

This example uses dHash because it's the shortest to write; a per-tile pHash (8×8 DCT) usually tolerates recompression better, and it's worth comparing them with the same WhatsApp test. In production it's better to decode once and cut the tiles from the in-memory buffer, because 256 `sharp` calls per photo are slow.

### Privacy of per-tile fingerprints

Publishing 256 fingerprints per photo is equivalent to publishing a blurry thumbnail, because the low frequencies of each tile allow reconstructing something similar. The NeurIPS 2024 study managed to partially invert PhotoDNA on faces, though not to recognize the person. For intimate photos that's not good enough. The standard mitigation is to commit each leaf with a random salt (leaf = hash of salt + fingerprint) and publish only the root and the global fingerprint; the owner reveals the per-tile fingerprints when she wants to prove an alteration. For the hackathon they can be published, but it's worth mentioning as a design decision.

## Layer 3: post-quantum signatures

ML-DSA-44 is the right choice for today: it's been a standard since August 2024 (FIPS 204), the library already chosen implements it, and C2PA 2.5 accepted it as a signature algorithm in October 2026. Falcon gives signatures four times smaller, but its standard doesn't exist yet.

There are two big families. **Lattice** signatures (ML-DSA and Falcon) base their security on short-vector problems in high-dimensional spaces: they're fast and medium-sized. **Hash-based** signatures (SLH-DSA, XMSS, LMS) depend only on SHA-2 or SHAKE being secure, the most conservative assumption there is, in exchange for large signatures or having to keep state.

| Algorithm | Standard | Public key | Signature | Speed in JS (Apple M4) | For ogproof |
| --- | --- | --- | --- | --- | --- |
| ML-DSA-44 | FIPS 204, final | 1,312 B | 2,420 B | Similar to ML-DSA-65 or faster | Signature of each photo |
| ML-DSA-65 | FIPS 204, final | 1,952 B | 3,309 B | 294 signatures/s, 610 verifications/s | If security level 3 is requested |
| Falcon-512 / FN-DSA | FIPS 206 not published (in approval since April 2026) | 897 B | 666 B | 749 signatures/s, 2,160 verifications/s, 14 keys/s | Future |
| SLH-DSA-128s | FIPS 205, final | 32 B | 7,856 B | Signing takes seconds | Log checkpoint signature, as a second family |
| SLH-DSA for few signatures | SP 800-230, draft (April 2026) | Small | Smaller than FIPS 205 | Fast verification | Up to 2^24 signatures per key: works for checkpoints |
| XMSS / LMS | SP 800-208, RFC 8391 / 8554 | Small | 1–3 KB | Fast | Risky: reusing an index breaks security |

Speeds from the [@noble/post-quantum documentation](https://jsr.io/@noble/post-quantum/0.7.1/README.md). FIPS 206 status on the [NIST PQC forum](https://groups.google.com/a/list.nist.gov/g/pqc-forum/c/1HXzjlMUU6Y/m/KNSPqC02BgAJ). ML-DSA support in [C2PA 2.5](https://c2paviewer.com/articles/c2pa-2-5-whats-new).

### Why not Falcon, even though it's smaller

Falcon uses floating-point arithmetic and a Gaussian sampling that's very hard to implement without leaking information through execution timing. Also, what `@noble/post-quantum` ships is round 3 Falcon, not FN-DSA, so a signature made today might not be compatible with the final standard. For a record that has to verify in 20 years, the already published standard is the better choice.

### Aggregation: sign once for many photos

There isn't yet a practical way to "add up" ML-DSA signatures into one, as is done with BLS on elliptic curves. The industry solves the size problem another way: it signs once the root of a Merkle tree containing thousands of elements. That's the idea of the [Merkle Tree Certificates](https://blog.cloudflare.com/bootstrap-mtc/) that Cloudflare and Chrome are testing for post-quantum HTTPS, and it's exactly what the ogproof log does: each checkpoint signs once for all photos registered up to that moment.

That lets us separate two signatures with different roles. The **user** signs her photo's root with her key (proof of who registered it), and the **log** signs the checkpoint (proof that the photo is in the public registry). If the user's key is generated in the browser and never leaves it, the pitch gains a line: "not even we can sign on your behalf".

### Hybrids

The IETF drafts ([composite signatures](https://datatracker.ietf.org/doc/draft-ietf-lamps-pq-composite-sigs/)) combine ML-DSA with Ed25519 or ECDSA: the signature is valid only if both are, so a flaw in the new algorithm doesn't leave everything exposed. It's not needed today, but it's a good answer if the jury asks what happens if ML-DSA breaks.

### Libraries

| Language | Library | Status |
| --- | --- | --- |
| TypeScript | [@noble/post-quantum](https://jsr.io/@noble/post-quantum/0.7.1/README.md) 0.7.1 | ML-DSA, SLH-DSA, round 3 Falcon. No independent audit; doesn't guarantee constant time |
| Rust | [ml-dsa](https://docs.rs/crate/ml-dsa/latest) 0.1.3 (RustCrypto) | Released December 9, 2026, unaudited |
| Rust | [fips204](https://docs.rs/crate/fips204/latest) and [slh-dsa](https://docs.rs/slh-dsa) | Pure Rust alternatives; compile to WASM |
| C with bindings | liboqs (Open Quantum Safe) | The most complete and widely used in research |

```ts
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { randomBytes } from "@noble/post-quantum/utils.js";

// Generate the key in the browser; the secret key never leaves the device
const keys = ml_dsa44.keygen(randomBytes(32));

// Sign the 32-byte Merkle root of the photo (argument order: message, secretKey)
const signature = ml_dsa44.sign(merkleRoot, keys.secretKey);

// Verify (argument order: signature, message, publicKey)
const valid = ml_dsa44.verify(signature, merkleRoot, keys.publicKey);
```

## Layer 4: Merkle tree versus Verkle, KZG and accumulators

A binary Merkle tree with SHA-256 is the right option, and not for lack of alternatives: the newer alternatives with smaller proofs depend on elliptic curves, which a quantum computer breaks.

In a Merkle tree each leaf is the hash of a tile and each node is the hash of its two children, up to a 32-byte root. To prove that a tile belongs to the signed photo it's enough to show the "sibling" hashes on the path to the root. With 256 tiles that's 8 hashes, 256 bytes. That lets you reveal only some tiles (for example, the edited area) and anyone can check they're part of the original record, without publishing the rest.

Two implementation details prevent known attacks. You need **domain separation** as in RFC 6962: leaf = SHA-256(0x00 ‖ data) and node = SHA-256(0x01 ‖ left ‖ right), so nobody can pass an internal node off as a leaf. And the leaf has to include the tile index, the grid size and the normalized dimensions, so tiles can't be reordered.

Since verification compares by distance, the leaf commits to the tile's full perceptual fingerprint (its 64 bits), not an exact hash of the pixels. The verifier receives the original fingerprint with its Merkle proof, confirms it's in the signed root, and only then computes the distance to the copy.

| Structure | Proof size | Assumption | Post-quantum | Status |
| --- | --- | --- | --- | --- |
| Binary SHA-256 Merkle | 32 B × log2(n) | Hash functions only | Yes | Standard (CT, Sigstore, Bitcoin) |
| Verkle (KZG) | \~48 B per element, nearly constant | Pairing-friendly curves | No | Ethereum abandoned it ([EIP-7864](https://eips.ethereum.org/EIPS/eip-7864)) |
| RSA accumulator | Constant | Groups of unknown order | No | Requires trusted setup |
| Lattice-based vector commitments | Variable | Lattices | Yes | Research |

Ethereum's case is a strong argument for the pitch. For years they planned to migrate to Verkle trees for their small proofs, and in EIP-7864 they chose a hash-based binary tree because Verkle "relies on elliptic curves that are not post-quantum secure". With 2^24 elements, a binary proof weighs about 768 bytes.

About the hash function: SHA-256 is the standard and is in WebCrypto and `@noble/hashes`. BLAKE3 is faster but changes nothing at this scale. Poseidon only matters if someday zero-knowledge proofs are wanted, because it's cheap inside a circuit. A 256-bit hash keeps about 128 bits of security against Grover's algorithm.

## Layer 5: transparency logs

For today our own SQLite log is enough, but it's worth copying the format of modern logs (C2SP *tlog-checkpoint*) and preparing the idea of **witnesses**, which is what answers "why trust ogproof?".

A transparency log is a list to which elements can only be added, organized as a Merkle tree. Every so often the log publishes a signed **checkpoint**: the tree size and its root. With that, anyone can request two proofs. The **inclusion** proof shows that a photo is in the tree. The **consistency** proof shows that today's tree contains yesterday's unchanged, that is, nobody deleted or rewrote history.

### How they evolved

Certificate Transparency (RFC 6962, 2013; version 2 in RFC 9162) invented the pattern for HTTPS certificates. Google implemented it in **Trillian**, a gRPC server with a database. The new generation is **tiled** logs: the tree is stored as fixed-size static files that can be served from a CDN, without a server to query. Let's Encrypt adopted it in Sunlight (2024), Google packaged it in **Tessera**, and Sigstore migrated its Rekor log to Tessera in [Rekor v2](https://blog.sigstore.dev/rekor-v2-ga/), available since October 2025.

Rekor v2 made two decisions that serve as a guide. It removed the search index from the log, because search isn't part of the proof. And it moved timestamps out of the log into a separate service. The same happens in ogproof: fingerprint search is a convenience that can fail by omission (not finding the original), but can never invent a match, because what gets verified is the signature and the inclusion.

### Witnesses: no need to trust the log

A malicious log could show one history to one person and a different one to another (*split view*). **Witnesses** are independent third parties that receive each checkpoint, check it's consistent with the previous one and co-sign it ([C2SP tlog-cosignature](https://www.github.com/C2SP/C2SP/blob/main/tlog-cosignature.md)). If the verifier requires, say, two co-signatures, the log can no longer lie without being noticed. Anchoring the checkpoint in Bitcoin (layer 6) plays a similar role and is easier to show in a demo.

### For today

An `entries` table in SQLite with the leaves in order, a function that computes the root and the proofs, and three routes: `GET /checkpoint`, `GET /proof/inclusion/:index` and `GET /proof/consistency/:old/:new`. The checkpoint is signed with ML-DSA on the server side. The standard C2SP format uses Ed25519, so ours would be a post-quantum variant: worth saying in the pitch as something nobody does yet. It's about 150 lines of TypeScript.

## Layer 6: timestamping

The recommendation is to timestamp each log checkpoint with OpenTimestamps, not each photo: a single timestamp covers all photos registered up to that moment, just like the checkpoint signature.

There are two ways to prove something existed on a date. An **RFC 3161** timestamp is issued by a timestamping authority (TSA) that signs "I saw this hash at such a time". It's the standard in legal documents and the one C2PA uses, but you have to trust the authority and today it signs with RSA or ECDSA. **OpenTimestamps** groups many hashes into a Merkle tree and puts the root in a Bitcoin transaction. The proof is a path of hashes from your data to a block header: it doesn't depend on any signature, only on SHA-256 and the network's accumulated work, so it remains valid in a post-quantum world even though Bitcoin's ECDSA signatures won't.

The practical limit is the wait. The calendar server responds right away with a "pending" proof, and confirmation in a block takes from minutes to a few hours. For the demo it's best to timestamp a checkpoint early in the day, so that by the afternoon there's a confirmed proof to show, and in the interface mark timestamps as "pending" or "confirmed in block N".

The cleanest library for TypeScript is [@lacrypta/typescript-opentimestamps](https://github.com/lacrypta/typescript-opentimestamps), from La Crypta in Buenos Aires: it has `submit`, `upgrade` and `verify`, and its only dependency is `@noble/hashes`. Its license is LGPL-3.0, which is not a problem for a hackathon project.

## Alternative: watermarks that localize the edit

There's a line of research that attacks the same problem as ogproof (showing which area was edited) from the opposite side: hide a mark inside the pixels and see where it breaks. A September 2026 benchmark concludes that none is ready for production, which reinforces ogproof's approach.

**Global** watermarks (Adobe's TrustMark, Meta's PixelSeal and Video Seal, Google's SynthID, Berkeley's StegaStamp) hide a message across the whole image to identify it later; they were already covered in the earlier research. What's new are the **localized** ones: EditGuard (CVPR 2024) embeds a fragile mark that breaks where there was an edit and a robust one for copyright; OmniGuard (CVPR 2025) improves on it; Watermark Anything (WAM, Meta) can hide several messages in different regions and say where each one is; MaskWM is the most recent.

The [local watermark benchmark](https://arxiv.org/pdf/2609.16832) tested five methods against 55 transformations. MaskWM was the best (localization with an IoU of 0.90 without attacks), but it's the one that degrades the image the most. The key finding: **AI inpainting can leave the mark near random even outside the edited area**, because those models regenerate the whole image and change pixels everywhere. Precisely the kind of edit ogproof wants to detect is the one that erases these marks.

SynthID deserves its own line: in October 2025 Google published the [SynthID-Image paper](https://arxiv.org/abs/2510.09263), which marks more than ten billion images, but the detector is still Google's and only answers with a probability.

For the pitch, the conclusion is that watermarks and fingerprints fail on different copies (together they cover 69% of altered copies, according to the October 2026 benchmark). ogproof could add a watermark as an optional search path in the future, but its advantage is not touching the photo.

## Alternative: zero-knowledge proofs about the edit

ZK proofs solve a different and very elegant problem, but they still take minutes to hours per image. They don't fit in a day; they do serve as a future vision in the pitch.

The idea: a camera signs the original photo; later someone crops it or lowers the brightness and publishes only the edited version along with a proof that "this image comes from a signed photo by applying only these allowed edits". The verifier checks the proof in milliseconds without ever seeing the original. It's the cryptographic answer to C2PA's problem that any edit breaks the signature.

| System | Year | What it proves | Cost to generate the proof | Verification |
| --- | --- | --- | --- | --- |
| [ZK-JPEG](https://eprint.iacr.org/2026/2039.pdf) | 2026 | JPEG compression (and edits) from a committed original | \~280–380 s for 2.2 MP; \~25 min for 10 MP | Interactive, not succinct |
| [VerITAS](https://eprint.iacr.org/2024/1066) (Stanford, Boneh) | 2024 | Edits on a photo with a C2PA-style signature | 3 to 13 min for 30 MP (US$0.13–0.54 on AWS) | Under 1 s |
| [ZK-IMG](https://ar5iv.labs.arxiv.org/html/2211.04775) | 2022 | Crop, scale, rotation, brightness, blur and others | 7.5 to 82 s in HD without hiding the original; up to \~617 s and 102 GB of RAM hiding it | 5–10 ms |
| PhotoProof | 2016 | Allowed edits, first proposal | 306 s for a 128×128 image | 500 ms |

ZK-JPEG is the closest to ogproof: it's the first to prove a **lossy compression**, which is what WhatsApp does. But in that model the platform that recompresses would have to generate the proof, and WhatsApp won't do that. ogproof avoids that problem because it doesn't need anyone's cooperation: it compares fingerprints afterwards.

A detail so as not to contradict the pitch: several of these systems use proofs based on elliptic curves (like KZG), which are not post-quantum. Variants based only on hashes (STARKs) are, and would be the natural choice for a future version of ogproof.

## Attacks and risks to have answers for

Each attack on this list has a design answer, and the most important one is in the interface: if no original is found, the verifier must never say "authentic", only "not registered".

| Attack | What the attacker achieves | ogproof's answer |
| --- | --- | --- |
| Evade the global fingerprint | Alter the photo enough that search doesn't find the original | The result is "not registered", never "authentic". PDQ holds up: 1% evasion with a realistic budget |
| Fingerprint collision | Fabricate an unrelated image that matches a registered photo, as happened with NeuralHash | After the global match, tiles are compared: if almost all differ, "unrelated" is reported |
| Register someone else's or an already edited photo first | Appear as the owner of the "original" | Stated limit: ogproof proves what changed after registration, not authorship. The Bitcoin timestamp shows who registered first |
| Invert the fingerprints | Reconstruct a blurry version of the photo from the published fingerprints | Salted leaves and selective disclosure (layer 2) |
| Log that shows different histories | Hide or rewrite records | Consistency proofs, witnesses and Bitcoin anchoring |
| Key theft or loss | Sign on someone else's behalf or lose the identity | Key generated and stored on the device; rotation recorded in the log as future work |
| False positives | Mark in red areas that were only recompressed | Threshold calibrated with real photos and flat tiles in gray as "inconclusive" |

An implementation risk also deserves a sentence: `@noble/post-quantum` has no independent audit and doesn't guarantee constant time. For a hackathon that's fine; for production an audited implementation or liboqs should be used.

## Sources

- [Robustness of PDQ, PhotoDNA and NeuralHash to evasion and inversion (NeurIPS 2024)](https://arxiv.org/html/2406.00918v2)
- [Benchmark of watermarks and fingerprints as soft bindings, arXiv 2610.04151 (October 2026)](https://arxiv.org/pdf/2610.04151)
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
