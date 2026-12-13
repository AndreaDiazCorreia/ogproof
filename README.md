# ogproof

ogproof registers a compact fingerprint of a photo and, when a copy of it circulates, shows which areas of the copy differ from the registered reference. The photo is processed on the device and never uploaded; the service stores only fingerprints and signed manifests.

Built for the SHIP BA hackathon, Buenos Aires, December 13, 2026.

## Current status

The H1.2 shared contract is merged. H1.3 image normalization of already decoded pixels is implemented in `src/engine/`. H1.4 fingerprints (global hash and regional descriptors) and a browser decoder for JPEG and PNG are implemented. H1.5 comparison of fingerprints is implemented with uncalibrated, caller-supplied thresholds. A [comparison demo](#try-the-comparison-demo), a [fingerprint demo](#try-the-fingerprint-demo) and a [normalization demo](#try-the-normalization-demo) exercise them. H1.6 adds an [offline evaluation runner](#run-the-offline-evaluation). The OpenTimestamps client in `src/registry/` stamps and upgrades proofs from the command line. H1.7 manifest creation and verification (RFC 8785 canonical bytes, domain-separated Merkle tree, ML-DSA-44 signature, registration id) is implemented in `src/registry/`; the signing seed is generated on the device and is the caller's to store. There is no working product website or server yet, and the remaining entry points are placeholders. Detection quality has not been measured. The sections below describe the intended product.

- [Shared TypeScript contract](src/contract/index.ts): types for the six operations.
- [Contract specification](docs/contract.md): processing, comparison, validation, exact signed bytes, timestamp states and transport.
- [Image normalization](docs/normalization.md): usage and decoder integration.
- [Fingerprints](docs/fingerprints.md): engine functions, browser decoder and its limits.
- [Comparison](docs/comparison.md): engine functions, unsigned demo file, manual steps and limits.
- [OpenTimestamps](docs/opentimestamps.md): stamping, upgrading and timestamp states.

The [unified proposal](docs/01-ogproof-unified-proposal.md) is the product reference. The contract adds proposed interoperability detail to it.

Deviations from the design documents:

- The product is web only. The website's Register screen replaces the mobile app described in the proposal; there is no mobile app or automatic gallery registration.
- The demo photo set lives in [demos/photos/](demos/photos/) instead of only the shared folder, with all metadata removed. `original1.jpg` is the reference: the iPhone HEIC converted to JPEG, stripped and resized to 1536 x 2048. `ia1.png` is an AI-edited copy, and the `-compressed` files are recompressed variants. `original1.jpg.ots` is an OpenTimestamps proof of the reference file submitted on December 13, 2026; the demo record is stamped separately once manifests exist.
- The grid is configurable (4 x 4, 8 x 8 or 16 x 16, baseline 8 x 8) instead of fixed at 64 regions, following Jota's explicit decision.

## Run the offline evaluation

```sh
npm install
npm run eval:smoke
```

Open `dist/eval-smoke/results/report.html`; `report.json` and `regions.csv` are next to it. This runs a generated synthetic set, which is not calibration or validation. To evaluate your own photos:

```sh
npm run eval -- --dataset path/to/dataset.json --policy path/to/policy.json --out path/to/results
```

The dataset format, metrics and decoder limits are in [docs/evaluation.md](docs/evaluation.md).

## Try the comparison demo

Download [demos/h1-5-comparison.html](demos/h1-5-comparison.html) (on GitHub, "Download raw file") and open it in a current browser. It needs no Node or server, and no image leaves the browser.

1. Choose a reference photo. Only its fingerprints are kept, and the grid locks.
2. Choose a locally edited copy. Red boxes on the copy mark regions that differ from the reference; gray areas are inconclusive.
3. Adjust the experimental thresholds. They are not calibrated.

It performs no cryptographic verification. See [docs/comparison.md](docs/comparison.md) for the full manual steps and limits. To run it from source, use `npm run dev` and open http://localhost:5173/comparison-demo.html.

## Try the fingerprint demo

Download [demos/h1-4-fingerprints.html](demos/h1-4-fingerprints.html) (on GitHub, "Download raw file") and open it in a current browser. It needs no Node or server, and the image never leaves the browser.

1. Choose a JPEG or PNG photo. The normalized preview, global hash and 64 tile descriptors appear.
2. Change the grid to 4 x 4 or 16 x 16. The descriptors are recomputed (16 or 256 tiles) and the global hash stays the same.
3. Click a region of the preview, or a row of the table, to see that tile's pixels, structure hash, mean, standard deviation and luminance variance.
4. Download the fingerprint JSON. It is compact JSON containing a `FingerprintSet` with the profile, global hash and tiles. Both fingerprint and comparison demos preserve every numeric value and default to 64 regions (8×8).
5. Rename a text file to `.jpg` and choose it. An "Unsupported format" error replaces the results.

To run it from source, use `npm run dev` and open http://localhost:5173/fingerprint-demo.html.

Hashes alone do not prove ownership: anyone with a copy of the image can compute them. Nothing here is signed, timestamped or compared, and values are not guaranteed to match across browsers.

## Try the normalization demo

Download [demos/h1-3-normalization.html](demos/h1-3-normalization.html) (on GitHub, "Download raw file") and open it in a current browser. It needs no Node or server, and the image never leaves the browser.

1. Choose a portrait photo (JPEG). The reported size is upright, and both previews show it the right way up, stretched to 512 x 512.
2. Choose a PNG with transparency. Transparent areas turn white.
3. Change the grid overlay between 4, 8 and 16. It only illustrates the regional layout; nothing is compared.
4. Download the normalized PNG and confirm it is 512 x 512.
5. Rename a text file to `.jpg` and choose it. An "Unsupported format" error replaces the results.

To run it from source, use `npm run dev` and open http://localhost:5173/normalization-demo.html. `npm run build:demo` (also part of `npm run build`) regenerates the committed demo files.

The demo relies on the browser's decoder and canvas for orientation, color conversion and alpha, so results are not certified to match across browsers or with another decoder.

## What it includes

- **Website** with two screens, running image processing, signing and verification in the browser:
  - **Register**: computes fingerprints, signs them and submits the manifest.
  - **Verify**: processes a suspicious copy, finds the reference and draws boxes over the areas of the copy that differ.
- **Index server**: stores manifests and returns candidates by fingerprint distance. It holds no authority; the browser verifies everything it returns.

## How it works

1. The image is oriented, normalized to 512 x 512 and split into a square grid.
2. A global 64-bit dHash is computed for search, plus a structure (dHash) and color descriptor per region.
3. The region descriptors form a SHA-256 Merkle tree. ML-DSA-44 signs the whole payload, not only the root: format, processing profile, comparison policy, global hash, Merkle root, signature algorithm, public key and the optional claimed time. The private key stays on the device.
4. The manifest (signed payload, signature, region descriptors and registration id) is sent to the index. Its registration id is anchored in Bitcoin with OpenTimestamps; the proof is stored outside the signed bytes.
5. To verify, the copy is fingerprinted the same way and candidates are fetched by global fingerprint. The browser checks each manifest's Merkle root, signature, id and timestamp, then compares regions one by one.

The manifest can be downloaded and verified without the index. Checking Bitcoin evidence still requires the necessary chain data.

The visual result, manifest integrity and timestamp status are reported separately. With a confirmed timestamp, ogproof shows that a reference signed by a given key existed before a given date, and which areas of a copy differ from it. It does not prove the photo was unedited before registration, and a failed search does not prove a photo was never registered.

## Shared operations

| Operation | Purpose | Owner |
| --- | --- | --- |
| `computeFingerprint` | Local image to global and regional descriptors | Coder 1 |
| `createManifest` | Fingerprints to a signed registration, on the device | Coder 2 |
| `registerManifest` | Submit an existing manifest and receive an acknowledgment | Coder 2 |
| `searchManifests` | Find candidate references by global fingerprint | Coder 2 |
| `verifyManifest` | Validate a reference and separately assess time evidence | Coder 2 |
| `compareFingerprints` | Calculate visual differences and normalized region boxes | Coder 1 |

## Grid, profile and calibration

The signed processing profile sets `grid.size`, the number of rows and columns:

| `grid.size` | Regions | Pixels per region |
| --- | --- | --- |
| 4 | 16 | 128 x 128 |
| 8 (baseline) | 64 | 64 x 64 |
| 16 | 256 | 32 x 32 |

Each structure hash is 64 bits at every size. Registration and verification must use the same complete processing profile and comparison policy; a different grid is rejected, not converted.

The contract supplies no default thresholds. The grid and thresholds must be calibrated together with the team's photos and evaluated on separate ones. Once the demo profile is frozen, changing the profile or policy requires registering the references again.

## Limitations

- The first profile assumes the same framing and allows resize and recompression. Crop, perspective, rotation and mirroring are out of scope.
- Boxes are drawn on the queried copy. There is no reconstruction or before/after view of the original.
- Fingerprints can leak information about the photo; compactness does not guarantee visual privacy.
- A valid signature does not make a visual match correct, and the key does not identify a person or whoever made a later edit.
- Search can miss references or return wrong candidates.
- A timestamp can remain pending. It does not establish capture time or authorship.

## Getting started

Requires Node.js 24 or later, which runs the TypeScript sources directly. `.npmrc` disables dependency install scripts. The website and server entry points are still placeholders.

```sh
npm install
npm run dev          # website at http://localhost:5173, proxies /api to port 3000
npm run dev:server   # index server on port 3000
```

| Script | Purpose |
| --- | --- |
| `npm run build` | Build the website into `dist/`, then the standalone demos |
| `npm run build:demo` | Regenerate the standalone demos in `demos/` |
| `npm start` | Run the index server |
| `npm run eval` | Run the [evaluation CLI](docs/evaluation.md) on a dataset and policy |
| `npm run eval:smoke` | Generate a synthetic set and evaluate it |
| `npm test` | Run `src/**/*.test.ts` with `node:test` |
| `npm run typecheck` | Type-check the whole project |

## Architecture

A single TypeScript package. Each folder has one owner, so tasks can proceed in parallel without touching the same files.

```
src/
  contract/   types for the six operations, plus sample data   both coders
  engine/     normalization, fingerprints, comparison           coder 1
  registry/   canonical bytes, Merkle, keys, manifest, OTS      coder 2
  server/     index API over node:http and node:sqlite          coder 2
  web/        Register screen (coder 1), Verify screen (coder 2)
  cli/        evaluation runner                                 coder 1
scripts/      build helpers
demos/        generated standalone demos, committed
```

Dependency rules:

1. `contract` imports nothing.
2. `engine` and `registry` import only `contract`, never each other.
3. `server` imports only `contract`. It is an untrusted index and does not need the engine.
4. `web` and `cli` are the only places that combine modules.
5. `contract` will export sample data so the website can be built before the engine exists; it has types only for now.

Modules are imported through the aliases in `package.json` (`#contract`, `#engine`, `#registry`). A single package avoids workspaces: Node does not strip types from files under `node_modules`, so linked workspace packages would need a build step.

Working conventions:

- One branch per task, named after its Todoist id (for example `feat/h1-4-fingerprint`), merged into `main` through a small pull request.
- Changes to `src/contract/` require agreement from both coders.
- Tests live next to the code as `*.test.ts`.

## Documentation

| Document | Contents |
| --- | --- |
| [contract.md](docs/contract.md) | Proposed shared contract (H1.2), awaiting review |
| [01-ogproof-unified-proposal.md](docs/01-ogproof-unified-proposal.md) | Current implementation proposal; takes precedence over the other design documents |
| [02-ogproof-project-overview.md](docs/02-ogproof-project-overview.md) | Problem statement and proposed solution |
| [03-ogproof-research-landscape.md](docs/03-ogproof-research-landscape.md) | Existing projects, base technologies and the gap ogproof covers |
| [04-ogproof-algorithms-by-layer.md](docs/04-ogproof-algorithms-by-layer.md) | Algorithm options for each layer and known attacks |
| [05-ogproof-mvp-summary.md](docs/05-ogproof-mvp-summary.md) | Short MVP summary, schedule and demo script |
| [06-ogproof-mvp-component-deep-dive.md](docs/06-ogproof-mvp-component-deep-dive.md) | Each MVP component in detail, with open decisions |
| [07-ogproof-mvp-diagram.excalidraw](docs/07-ogproof-mvp-diagram.excalidraw) | MVP diagram; open at [excalidraw.com](https://excalidraw.com) |

## License

[MIT](LICENSE)

A [standalone example report](demos/h1-6-evaluation-report.html) is committed for
reviewers. It is actual output from the synthetic smoke run, not a real-photo
benchmark or a calibrated policy. Run `npm run eval:smoke` to generate a fresh
report with your machine's timings; use `npm run eval` for your own dataset.
