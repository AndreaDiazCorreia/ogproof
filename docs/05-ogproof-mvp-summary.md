# ogproof: Hackathon MVP Summary (December 13, 2026)

Diagram: [07-ogproof-mvp-diagram.excalidraw](07-ogproof-mvp-diagram.excalidraw) (open at excalidraw.com).

## Core idea

Trust is decentralized; storage doesn't matter. Registering a photo produces a self-verifiable **manifest**, and the ogproof server is only an **index** for searching, with no authority: if it lies, the signature or the timestamp won't verify.

## Product shape

A single website (works on laptop and phone) with two screens: **Register** and **Verify**. All computation runs in the browser. No native app. The browser extension (right-click "verify with ogproof") and an npm library for platforms are left as the next step for the pitch.

## Register

1. The user picks a photo from her gallery. The photo never leaves the device.
2. It's normalized to 512×512, split into 8×8 blocks, and a 64-bit dHash is computed per block, plus a global fingerprint.
3. The fingerprints form a SHA-256 Merkle tree (RFC 6962 prefixes) with a root.
4. The root is signed with ML-DSA-44 (`@noble/post-quantum`). The key is generated the first time and lives in the browser.
5. Manifest = fingerprints + root + signature + public key (JSON).
6. The manifest hash is anchored in Bitcoin with OpenTimestamps (free, no wallet; it's "pending" instantly and confirms within one to several hours).
7. The manifest is published to the index and the user downloads a backup copy.

## Verify

1. Anyone uploads a suspicious image (WhatsApp, screenshot, no metadata).
2. The same fingerprints are computed.
3. The most similar manifest is searched in the index by global fingerprint (or a local manifest is dragged in, without the index).
4. Three checks independent of the index: ML-DSA signature, recomputed Merkle root, OpenTimestamps timestamp.
5. Block-by-block comparison: blocks that differ are marked in red.
6. If there's no similar original: "not registered", never "authentic".

## Why this way

- 8×8 blocks instead of 16×16: more stable against WhatsApp recompression.
- Global dHash instead of PDQ: avoids integrating an untested WASM; with few photos there's no difference.
- Ruled out: Ethereum/Arweave (payments and wallets), IPFS (someone has to pin the files, so it's back to being a server) and a transparency log with witnesses (weeks of infrastructure).

## Must-have and extras

Must-have: the full register and verify flow with the red box. Extras, in order: offset search (light crops), visible inclusion proof, installable on the phone as a PWA. Cut for today: PDQ, the Firecrawl monitor, video and PDF.

## Schedule (Buenos Aires time)

| Time | What |
| --- | --- |
| 12:00–13:00 | Calibrate the threshold with the original photo, the WhatsApp copy and the edited one (if it fails, switch to pHash). Test OpenTimestamps CORS. **Register the demo photos early.** |
| 13:00–14:30 | Registration flow |
| 14:30–16:00 | Verifier with red overlay |
| 16:00–17:00 | UI and deploy |
| 17:00 | Code freeze, backup video and rehearsal |
| 17:30–18:00 | Slides |

## Demo (90 seconds)

1. Register a photo of the jury live (timestamp "pending").
2. Send it through WhatsApp and verify it: "no changes".
3. Verify a photo registered in the morning and edited with AI: red box, valid signature, timestamp confirmed in Bitcoin.
4. Verify with the downloaded manifest, without the server.

Closing line: "Adobe keeps the proof inside the file and WhatsApp strips it; we take it out of the file, show what changed, and you don't need to trust anyone."

## Still to confirm

The team (size and profiles), whether prior code is allowed, whether the demo runs on Vercel or on the laptop, and which tool is used to edit the demo photo.
