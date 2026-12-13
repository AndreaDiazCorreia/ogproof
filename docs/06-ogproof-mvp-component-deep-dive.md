# ogproof: MVP Component Deep Dive

SHIP BA, December 13, 2026 · Andrea Díaz

This document walks through each component of the MVP with three questions: **what it contributes**, **how it works** and **why it was chosen this way**. At the end of each part are the open decisions. The short MVP summary is in [05-ogproof-mvp-summary.md](05-ogproof-mvp-summary.md) and the diagram in [07-ogproof-mvp-diagram.excalidraw](07-ogproof-mvp-diagram.excalidraw).

## The idea in one paragraph

When someone registers a photo, ogproof computes in the browser a fingerprint of each area of the image, signs those fingerprints with a post-quantum key that only the user holds, and seals the result in Bitcoin. All of that ends up in a small file, the **manifest**, which verifies on its own, without asking anyone anything. Later, anyone can upload a copy (for example, the one that arrived via WhatsApp) and ogproof finds the similar manifest, checks the signature and the timestamp, and compares area by area to mark in red what changed. The ogproof server only helps find manifests: if it lied, the signature or the timestamp wouldn't check out.

What ogproof proves is narrow, and it's best to say it that way in the pitch: that **this image matches one registered by this key before this date**, and **which areas changed since then**. It doesn't prove the photo wasn't edited before it was registered, and it says nothing about images that were never registered.

```text
REGISTER (browser)                            VERIFY (browser)
photo -> normalize 512x512                    copy -> normalize 512x512
      -> global hash + 64 per-tile hashes          -> global hash -> search index
      -> Merkle tree -> root                       -> check signature, root and timestamp
      -> ML-DSA-44 signature of the root           -> align and compare tiles
      -> JSON manifest                             -> result: no changes / red areas / not registered
      -> OpenTimestamps timestamp
      -> upload to index + download copy
```

---

## 1. Per-tile perceptual fingerprints

### What it contributes

It's the heart of the differentiator. An ordinary cryptographic hash (SHA-256 of the file) changes completely if WhatsApp recompresses the photo, so it's useless for recognizing a copy. A perceptual fingerprint describes the *shape* of the image (where it gets lighter and where it gets darker) and survives recompression, resizing and metadata loss. By computing it per tile, we know not only whether the image changed, but **where**. That's what Adobe Content Credentials doesn't show.

### How it works

**Normalize.** The image is decoded, the EXIF orientation is applied, it's converted to grayscale and brought to 512×512 pixels. Orientation matters because phones store many photos "lying down" with a tag that says how to rotate them, and WhatsApp applies the rotation and strips the tag. If registration doesn't rotate, the original and the copy end up rotated relative to each other and everything comes out red. In the browser this is solved with `createImageBitmap(file, { imageOrientation: "from-image" })`.

The downscaling has to be **deterministic**. Chrome, Safari and Firefox don't downscale the same way with canvas, and going from 4000 px to 512 in one jump creates aliasing. If you register in one browser and verify in another, noise appears that looks like an edit. That's why it's better to read the canvas pixels at the original size and downscale in pure JavaScript, averaging each area. It's a few lines and gives the same result everywhere.

**Cut into tiles.** An 8×8 grid gives 64 tiles of 64×64 pixels. 8×8 was chosen over 16×16 because larger tiles have more content and are more stable under recompression. The cost is that a very small edit (a number on a sign) may not be enough to change a whole tile.

**Hash each tile (dHash).** Each tile is reduced to 9×8 pixels and each pixel is compared with its right-hand neighbor: if it's brighter, bit 1; otherwise, bit 0. Eight comparisons per row times eight rows gives 64 bits. dHash measures gradients, not absolute brightness, so an overall brightness adjustment barely moves it.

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

**Global fingerprint.** It's the same 64-bit dHash but over the whole image. It doesn't localize anything; it's used to **find** the original in the index.

**Compare.** The distance between two fingerprints is the number of differing bits (Hamming distance, from 0 to 64). This makes the threshold intuitive: an intact tile after WhatsApp usually stays between 0 and 6, and a tile replaced with new content tends toward 32, which is what chance would give. The initial per-tile threshold is 12, and 10 for the global fingerprint.

**Flat tiles.** In a sky or a wall, neighboring pixels are nearly identical and the comparison is decided by JPEG noise, so the bits flip at random. At registration the variance of each tile is stored; if it's very low, the verifier shows it in gray as "inconclusive" instead of red.

**Alignment.** If the copy is cropped by a few pixels, the whole grid shifts and each tile ends up containing something else. The cheap fix is for the verifier to try shifts of up to ±8 pixels on the copy and keep the one with the lowest median distance. The original isn't touched. The full version (ORB keypoints and homography with opencv.js, which covers scale and rotation) is left as an extra.

### Why this way

dHash rather than pHash because it's the simplest to write and debug in an afternoon. pHash (a DCT per tile) usually tolerates recompression better, so it's plan B if calibration fails. Global dHash rather than PDQ because PDQ requires integrating a WASM we haven't tested, and with few registered photos there's no practical difference. Learned fingerprints (DINOv2, DINOHash) need to load a model of hundreds of MB.

### Open decisions

The threshold is **measured**, not guessed: register the original photo, verify the WhatsApp copy and the edited one, and look at the distances of healthy and edited tiles. If healthy tiles often exceed 10, switch to pHash. It's also still to be decided whether to show the result as binary (red or not) or graded, with red intensity proportional to distance; graded is more honest and looks better in the demo.

---

## 2. Merkle tree

### What it contributes

We have to be honest about this: **in today's MVP it isn't essential**. Since the manifest carries all the fingerprints, signing a hash of the full list would be enough. The tree contributes three things that matter for what comes next, which is why it's worth building from the start:

The first is **selective disclosure**. With a tree you can publish only the root and later reveal some tiles with their proof (the "siblings" on the path to the root), and anyone can check they belong to the signed photo without seeing the rest. That's useful for privacy (the fingerprints of 64 tiles amount to a very blurry thumbnail) and for redacting sensitive areas.

The second is **scaling** to video, PDFs and long documents, where there are thousands of pieces (frames, pages, paragraphs) and you don't want to download everything to check one.

The third is fitting in with **transparency logs** and OpenTimestamps, which work with inclusion proofs in Merkle trees.

### How it works

Each leaf is the hash of a tile; each internal node is the hash of its two children; at the top is a 32-byte root. With 64 leaves the tree has 6 levels, and a tile's proof is 6 hashes (192 bytes).

RFC 6962 (Certificate Transparency) prefixes are used for domain separation: `leaf = SHA-256(0x00 ‖ data)` and `node = SHA-256(0x01 ‖ left ‖ right)`. Without that, someone could present an internal node as if it were a leaf. And each leaf includes the tile index, so tiles can't be reordered.

A non-obvious detail: since verification compares by distance and not by equality, the leaf commits to the tile's **perceptual fingerprint** (its 64 bits), not an exact hash of the pixels. The verifier receives the original fingerprint, confirms it's in the signed root, and only then computes the distance against the copy.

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

### Why this way

A binary Merkle tree with SHA-256 is what Certificate Transparency, Sigstore and Bitcoin use, and it depends only on hash functions, which remain secure against quantum computers. Alternatives with smaller proofs (Verkle, KZG, RSA accumulators) depend on elliptic curves or groups that a quantum computer breaks. Ethereum planned to migrate to Verkle for years and in EIP-7864 went back to a binary hash tree precisely for that reason. It's a good answer for the jury.

### Open decisions

If a **salt** is added per leaf (leaf = hash of random salt + fingerprint), the public manifest can carry only the root, and the fingerprints are revealed when the owner wants to prove an alteration. For today I recommend not doing it, because it complicates the verification flow from the index, but mentioning it as a privacy decision.

---

## 3. ML-DSA-44 keys: generation and storage

### What it contributes

The signature answers **who** registered the photo, or more precisely, which key. Since the key is generated and lives in the browser, ogproof never sees it: "not even we can sign on your behalf". And being post-quantum, the signature will still be valid in 20 years, which is the horizon of a news archive or legal evidence.

### How it works

The first time the user registers something, the browser generates 32 random bytes (the **seed**) and derives the ML-DSA-44 key pair from it. The only thing that needs storing is the seed, because the keys can be regenerated from it. It's stored in the browser's IndexedDB. What gets signed is the Merkle root (plus a header, see part 4).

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

The public key is 1,312 bytes and the signature 2,420. To show "who signed" in the UI, a **short fingerprint** of the public key is used (for example, the first 8 bytes of its SHA-256 in hex), the same way SSH key fingerprints are shown.

### Why this way

ML-DSA-44 has been a standard since August 2024 (FIPS 204), `@noble/post-quantum` includes it, and C2PA 2.5 accepted it in October 2026, so ogproof is aligned with the industry. Falcon gives signatures four times smaller, but its standard (FIPS 206) hasn't come out yet and what the library ships is the round 3 version, which might not be compatible with the final one. SLH-DSA is more conservative but takes seconds to sign and weighs almost 8 KB.

### Limits worth saying out loud

A key is not an identity. The signature proves "the same key that signed this signed that", not "Andrea Díaz". Linking the key to a person or a media outlet (a domain, a verified profile) is future work. Also, if the user clears the browser data, she loses the key: already registered photos still verify, but she can't keep signing with the same identity. That's why the app must offer **exporting the seed** as a backup file. And `@noble/post-quantum` has no independent audit and doesn't guarantee constant time, which is fine for a prototype but should be mentioned.

### Open decisions

Whether the seed is stored in plain text in IndexedDB or encrypted with a password. For the demo, plain text is enough; in the pitch we say the next step is to encrypt it with a passkey.

---

## 4. Manifest format

### What it contributes

The manifest is **the proof**. Everything else (the index, the website) is convenience. A manifest has to be verifiable with just the file and the image, without a server, today and many years from now. That's why it must carry everything needed inside it and describe precisely how the fingerprints were computed.

### How it works

It's a JSON with three parts: the **parameters** (how everything was computed), the **fingerprints** (global and per tile) and the **proof** (root, public key, signature). The OpenTimestamps timestamp goes in a separate file or in a field outside the signed content, because the timestamp is computed over the already signed manifest.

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

What gets signed isn't just the root. If only the root were signed, someone could change the parameters (for example, claim the grid was 16×16) without breaking the signature. That's why the signed message is:

```text
message = "ogproof/v1" ‖ SHA-256(canonical params ‖ globalHash) ‖ merkleRoot
```

The parameters are serialized canonically (JSON with sorted keys, no whitespace, per RFC 8785) so the same content always yields the same bytes. The `claimedAt` field is the date the browser reports: **it is not trusted**. The date that counts is the Bitcoin timestamp's.

### Why this way

JSON because it can be read, debugged and dragged into the website without tools. A binary format (CBOR, as C2PA uses) would be smaller, but the manifest weighs about 6 KB and that's not a problem. Versioning the format from day one (`ogproof/v1`) lets us switch from dHash to PDQ later without breaking old manifests.

### Open decisions

Whether the manifest carries a **thumbnail** of the photo. It would help a lot in the verifier UI (showing original and copy side by side), but it breaks the idea that the photo never leaves the device. I recommend not including it and drawing the red box over the copy.

---

## 5. Timestamp with OpenTimestamps

### What it contributes

It answers **when**. Without a timestamp, anyone could take someone else's photo, register it today and claim it's been theirs all along, or fabricate a manifest with a fake date. The timestamp proves the manifest existed before a certain Bitcoin block, and that proof doesn't depend on trusting ogproof or anyone.

### How it works

The SHA-256 of the signed manifest is computed and sent to the OpenTimestamps calendar servers. The calendars gather thousands of hashes from around the world into a Merkle tree and put the root into a Bitcoin transaction. The response is immediate but **pending**: an `.ots` file that says "this hash is in my queue". One to several hours later, the block is mined and an **upgrade** is done: the calendar is asked for the full path from our hash to the block header. From that moment the proof is self-contained: anyone can verify it by recomputing hashes and comparing with the block header, which can be obtained from any node or explorer.

It's free, needs no wallet or payments, and the proof is pure SHA-256. That makes it post-quantum even though Bitcoin signs its transactions with ECDSA: what's used is the hash chaining and accumulated work, not the signatures.

The library is `@lacrypta/typescript-opentimestamps` (from La Crypta, in Buenos Aires), which has `submit`, `upgrade` and `verify`.

### Why this way

The standard alternative is RFC 3161 timestamps, which C2PA uses: an authority signs "I saw this hash at this time". You have to trust the authority, and today they sign with RSA or ECDSA. Ethereum or Arweave would give faster confirmation, but require wallets and payments.

### Risks for the demo

The first is **CORS**: if the calendars don't accept requests from the browser, the `submit` has to go through a server function (which only forwards the hash, without being able to cheat). It has to be tested in the first hour. The second is the **wait**: that's why the demo photos are registered early, so that by the afternoon the timestamp is already confirmed and on stage both states can be seen, "pending" on the photo registered live and "confirmed in block N" on the morning one.

### Open decisions

Who does the upgrade. The user's browser can do it when she reopens the app, or the index in the background (there's no risk: the upgrade only adds verifiable steps to the proof). I recommend the index does it, because the user may never come back.

---

## 6. Index and search

### What it contributes

It solves a practical problem: whoever receives a photo via WhatsApp doesn't have the manifest. The index stores manifests and lets you find the one matching an image from its global fingerprint. It's the part that makes the product usable, but **it's not part of the proof**.

### How it works

On registration, the browser uploads the manifest. The server checks the signature before storing it (to avoid filling up with junk, not because its check counts as proof) and indexes it by global fingerprint. On verification, the browser sends only the copy's global fingerprint (64 bits, not the image) and the server returns the closest manifests by Hamming distance. With hundreds or thousands of records, scanning them all is enough; at large scale a binary index like FAISS or *multi-index hashing* would be used.

```text
POST /manifests          body: manifest JSON       -> 201 | 400 (bad signature)
GET  /search?g=<hex64>   -> [{ manifest, distance }] (top 5, distance <= 10)
POST /ots/upgrade        (background job, upgrades pending stamps)
```

### Why the server doesn't need to be trusted

If the index lies, it can only do two things. It can **hide** a manifest, and then the verifier says "not found", which is annoying but not deceptive; besides, the user has her downloaded copy. Or it can **return a wrong or fake manifest**, and then the signature, the timestamp or the tile comparison fails. It can't fabricate a proof that checks out. That lets us say in the pitch that trust is decentralized even though there's a server.

### Why not IPFS or blockchain

IPFS needs someone to "pin" the files so they don't disappear, so there's a server again, with more complexity. Storing manifests on a blockchain requires payments and wallets. The Bitcoin timestamp already provides the only thing that needs to be public and immutable: the date.

### Open decisions

Where the index lives: SQLite on our own server, or a managed service (Supabase, Vercel KV) if deployed on Vercel. This depends on what's decided in the deploy thread. And whether the search sends the global fingerprint in the clear: for today, yes; in the future, query privacy can be considered.

---

## 7. Verifier: result states and UI

### What it contributes

It's what the jury sees, and it's where an authenticity product becomes honest or misleading. The golden rule: **never say "authentic"**. ogproof can only say "matches a record" and "these areas changed".

### How it works

The verifier runs four checks independent of the server: that the ML-DSA signature is valid for the manifest's public key, that the Merkle root recomputed from the fingerprints matches the signed one, that the OpenTimestamps timestamp checks out against a Bitcoin block, and the tile-by-tile comparison after alignment. With that it builds one of these states:

| State | When | What the UI says |
| --- | --- | --- |
| Not registered | No manifest at global distance ≤ 10 | "We didn't find a record of this image. That doesn't tell you whether it's real or fake." |
| Invalid manifest | Signature or root fails | "There's a similar record, but its signature isn't valid. Don't trust it." |
| No changes detected | Everything valid and no tile exceeds the threshold | "Matches an image registered by key a1b2… before block N (date). We didn't detect changes." |
| Altered | Everything valid and one or more tiles exceed the threshold | "Matches a record, but these areas changed afterwards." + red box |
| Timestamp pending | Valid signature, timestamp not yet confirmed | Same as above, with "date not yet confirmed in Bitcoin" |

Flat tiles are painted gray as "inconclusive". The red box is drawn over the copy; if the red tiles are contiguous, it's better to merge them into a single box, which reads much better than a scattered grid.

The verifier also accepts **dragging in a local manifest**. That path doesn't touch the server and is step 4 of the demo: "we turn ogproof off and the proof still works".

### Why this way

The most common mistake in products of this kind is showing a green check that people interpret as "this is true". A photo can be registered and still be misleading (it was registered after being edited, or shows something out of context). That's why the copy says what was proven and nothing more. It's also a strong answer if the jury asks about the limits.

### Open decisions

Whether to show the technical detail (per-tile distances, Bitcoin block number, key fingerprint) in a collapsible panel. I recommend yes: the technical jury loves opening it, and it doesn't bother anyone else.

---

## Summary: what each piece contributes

| Piece | Question it answers | If it's missing |
| --- | --- | --- |
| Per-tile fingerprints | Which area changed? | You only know "same or different", like an ordinary hash |
| Global fingerprint | What's the original of this copy? | You need to have the manifest at hand |
| Merkle tree | Is this tile part of the record? (without seeing the rest) | Nothing today; tomorrow no privacy or scale |
| ML-DSA-44 signature | Who registered it? | Anyone can fabricate a manifest |
| Manifest | Where's the proof? | The proof depends on the server |
| OpenTimestamps | Since when has it existed? | Someone else's photo can be registered with a fake date |
| Index | How do I find the manifest? | Only whoever received the manifest can verify |
| Verifier | What can I claim? | It claims too much ("authentic") |

## Limits to state before they're asked

ogproof doesn't prove the photo wasn't edited before registration, nor that it shows something true. It doesn't cover images that were never registered. Heavy crops, rotations or mirroring can produce false reds until keypoint alignment is in place. Per-tile fingerprints leak a very blurry version of the image, which is solved with salted leaves. And a key is not an identity: linking it to a person or outlet is the next step.
