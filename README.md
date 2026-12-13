# ogproof

ogproof registers a compact fingerprint of a photo and, when a copy of it circulates, shows which areas of the copy differ from the registered reference. The photo is processed on the device and never uploaded; the service stores only fingerprints and signed manifests.

**Live instance:** https://ogproof-index.fly.dev (website and index API on one origin)

Built for the SHIP BA hackathon, Buenos Aires, December 13, 2026. Detection thresholds are a demo calibration on [four photos](docs/h3-1-calibration.md) with no held-out evaluation, not a measure of general accuracy.

## Contents

- [How it works](#how-it-works)
- [Using the website](#using-the-website)
- [Reading the result](#reading-the-result)
- [Keys, bundles and limits](#keys-bundles-and-limits)
- [Development](#development)
- [Deployment](#deployment)
- [Standalone demos](#standalone-demos)
- [Architecture](#architecture)
- [Documentation](#documentation)

## How it works

1. The image is oriented, normalized to 512 x 512 and split into a square grid (8 x 8 by default).
2. A global 64-bit dHash is computed for search, plus a structure hash and a color descriptor per region.
3. The region descriptors form a SHA-256 Merkle tree with domain-separated leaves and nodes. ML-DSA-44 signs the whole payload, not only the root: format, processing profile, global hash, Merkle root, signature algorithm, public key and the optional claimed time. The comparison thresholds are not signed; whoever verifies applies their own. The private key stays in the browser.
4. The manifest is sent to the index server, which validates it, stores it and anchors its registration ID in Bitcoin with OpenTimestamps. The proof is kept outside the signed bytes.
5. To verify, a copy is fingerprinted the same way and candidates are fetched by global hash distance. The browser checks each candidate's Merkle root, signature and ID, then compares the regions one by one.

The index server is untrusted: it returns candidates by distance and never decides whether something matches. A manifest can also be exported as a bundle and verified without the server.

Visual result, manifest integrity and timestamp status are reported separately. With a confirmed timestamp, ogproof shows that a reference signed by a given key existed before a given date, and which areas of a copy differ from it. It does not prove the photo was unedited before registration, and a failed search does not prove a photo was never registered.

## Using the website

Open https://ogproof-index.fly.dev in a current desktop or mobile browser. Only fingerprints and signed manifests are sent; pixels, file names and the private key stay on the device. Everything published to the public instance can be found by anyone, so only test photos belong there.

### Register

1. On **Register**, choose a JPEG, PNG or still WebP photo. The page fingerprints it, signs a manifest, verifies it. The registration ID and public key fingerprint are under **Registration details**.
2. Choose **Publish to index**. Nothing is sent before that. "Registered in the index" appears only after a valid acknowledgment for the same registration ID, with the server's receipt time and reported timestamp state.
3. Publishing again sends the same signed manifest byte for byte: no new signature and no new time. This is the retry path after a failure, and also how to refresh the reported timestamp state.
4. A registration is saved in the browser before it is sent. If the attempt fails, for example in airplane mode, it stays under **Waiting to be published**, survives a reload, and is sent again when the connection returns, every minute, or with **Send now**. It leaves the list once the server acknowledges that registration ID; **Remove** drops it without sending, also in other open tabs. An entry signed with comparison settings the page no longer uses stays in the list, marked, and can still be published.
5. **Download bundle** exports the signed manifest as JSON for verification without the server.

### Check

The app opens on **Check**; **Register** is the second tab.

1. On **Check**, choose **Search the index**, then a resized, recompressed or edited copy. Candidates within 16 bits of global distance are listed with a short ID and a distance computed in the browser; **Technical info** shows the full record.
2. Choose **Compare** to see the regional map over the copy. Setup collapses after comparison; **Change photo or candidate** reopens it, including the selected bundle download.
3. Alternatively, import a bundle and choose a copy. An imported bundle is an explicit reference, so every region is compared even above the search cutoff.

How the website treats the server:

- **Every candidate is verified locally** against the app's supported profile, and its distance is recomputed. Tampered, unsupported, repeated or out-of-range records are left out and counted. A valid candidate is not necessarily the right reference, so the page never selects one automatically.
- **"No match found"** means the server returned nothing usable within the cutoff. A failed request is reported as a failure, not as no match.
- **Timestamps** are checked on the device. Selecting a candidate or importing a bundle opens its **Reference record**: signature, signing key fingerprint, device-declared time and timestamp state. A proof is shown as confirmed only after the page fetches the Bitcoin block header it names from mempool.space, checks the header's hash and proof of work, and matches its merkle root. mempool.space is trusted for which block is on the main chain at that height. Otherwise it is pending, not checked or rejected. The state the server reports at publication stays labelled as the server's claim.
- **Requests** go only to `/api` on the page's own origin, time out after 20 seconds and are limited to 2 MB, plus block header requests to mempool.space that carry only a block height or hash.

## Reading the result

The photo takes priority after comparison: setup collapses, and one verdict with one count sits above the image. **Change photo or reference** reopens the controls. Errors reopen setup; timestamp errors remain indicated even when it is closed.

- **Differences detected**, **Inconclusive** and **No differences detected** come with **X of N regions flagged relative to the reference**: the regions above any threshold, each counted once. It does not represent edited pixels or confidence.
- **Fingerprint matches** appears when the global hash and every region descriptor, including luminance variance, equal the reference. The photo is shown without overlay controls or marks, even where a flat area would otherwise leave the result inconclusive; the inspector and **Result details** still report that limit. It does not prove that the files or pixels are identical, or anything about authenticity.
- **Structure**, **Color** and **Combined** show how many regions each view marks. Combined is the union, not the sum. Structure is the default, and reads `n/a` when no region could be assessed.
- A line beside the verdict says how many regions have too little texture to assess structure. That is missing evidence, not an unchanged region. **Show unassessable structure** hatches them; it is off at first, applies to Structure and Combined, and keeps its setting for later comparisons. Color is measured everywhere.

| View | Marks regions above | Shade | Fixed full scale |
| --- | --- | --- | --- |
| Structure | The structure threshold | Region structure hash distance | 64 bits |
| Color | A color threshold | Larger of the mean and standard deviation RGB channel deltas | 255 |
| Combined | Either | Larger of the two fractions available | |

- Marked regions have a thin outline and a shade that is stronger for larger values, scaled by the square root of the fraction of full scale. The scale is fixed across photos. It is not a probability or an object outline. Unmarked does not mean unchanged.
- **Hold to hide** (pointer, Space or Enter) shows the bare photo. **View options** holds the shading strength (35% at first; outlines do not fade) and **Show overlay**.
- Selecting a region by click, or arrow keys and Enter, opens the inspector beside the photo, or below it on a narrow screen, with what differs there. **Measurements** holds the bit and color values and the applied thresholds. **Close** or Escape closes it and returns to the region.
- **Result details** contains the structure and color counts with their denominators and overlap, caveats, global distance, search cutoff and global fingerprint agreement: `(64 - distance) / 64`, the share of matching hash bits, not the share of the image unchanged. It also names the applied comparison policy, its version and its region thresholds.

Result wording follows the design: "No match found", never "not registered"; "Differences detected relative to the reference", never "altered". ogproof does not infer AI use, identity, authorship or capture time.

## Keys, bundles and limits

- **Key.** A 32-byte ML-DSA-44 seed is generated in the browser and stored unencrypted in IndexedDB. It is never exported or included in a bundle. Clearing site data deletes it permanently, and the browser may evict it. If storage is unavailable, a clearly labelled session-only key is used. Registrations waiting to be published are kept in IndexedDB as well, with the photo's file name, which never leaves the device; when storage is unavailable the list lasts only until the page closes. The served pages carry a Content Security Policy that only allows same-origin scripts.
- **Bundle.** Compact `ManifestBundle` JSON. Import rejects duplicate keys, files over 256 kB, bare fingerprint files and any manifest whose profile differs from the one built into the app.
- **Search cutoff.** Index search accepts a global distance of at most 16, set once in `src/web/app-config.ts`. The browser sends it to the server and enforces it again on the distance it computes itself. It is experimental and uncalibrated, and it is not signed, so changing it does not require registering references again.
- **Policy.** The app applies version 2, the [demo calibration](docs/h3-1-calibration.md): a region differs above structure distance 20 or above mean or standard deviation color delta 4; flat variance 25. It is local configuration in `src/web/app-config.ts`, not part of a registration. A change to its values takes a new version number and build, not new registrations, so the same reference and copy can then get a different result. Manifests registered earlier also contain a signed policy: their bytes and IDs still verify, and that policy is checked for shape and never applied. The app policy's `globalMaxHamming: 12` does not control index search, while the evaluation CLI and the comparison demo apply their own policy's value.
- **What needs a new registration.** A different processing profile or fingerprint algorithm produces different fingerprints, so photos must be registered again. A change to how fingerprints are interpreted, such as thresholds or the search cutoff, does not.
- **Matching is perceptual.** It tolerates resizing and recompression and can miss fine details. The first profile assumes the same framing: crop, perspective, rotation and mirroring are out of scope.
- **Signatures.** A valid signature only shows that the manifest is unchanged since the holder of that key signed it. The key does not identify a person.
- **Privacy.** Fingerprints are compact but not visually private: regional color descriptors allow a coarse sketch of the photo, and one public key links every registration made from the same browser.
- **Timestamps** can remain pending for hours. They do not establish capture time or authorship; the device time in the manifest is a signed declaration.

## Development

Requires Node.js 24 or later, which runs the TypeScript sources directly. `.npmrc` disables dependency install scripts.

```sh
npm install
npm run dev:server   # index server on port 3000
npm run dev          # website at http://localhost:5173, proxies /api to port 3000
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

CI runs `npm run typecheck` and `npm test` on every pull request and on pushes to `main`. Branching, commit, testing and style conventions are in [CONTRIBUTING.md](CONTRIBUTING.md).

### Image formats

| Where | Accepted |
| --- | --- |
| Website and browser demos | JPEG, PNG and still WebP (lossy, lossless, with or without alpha) |
| Evaluation CLI | JPEG and PNG |

The format is detected from the bytes, not the file name. Animated WebP is rejected. WebP orientation is left to the browser and has not been verified across browsers.

### Offline evaluation

```sh
npm run eval:smoke
npm run eval -- --dataset path/to/dataset.json --policy path/to/policy.json --out path/to/results
```

The smoke run writes `dist/eval-smoke/results/report.html`, `report.json` and `regions.csv` from a generated synthetic set; it is not calibration. A [committed example report](demos/h1-6-evaluation-report.html) shows its output. The dataset format and metrics are in [docs/evaluation.md](docs/evaluation.md).

```sh
node scripts/fingerprint-parity.ts [--policy path/to/policy.json] [--export path/to/folder]
```

Computes the fingerprints of the reference photos in `demos/photos/`, plus an EXIF-rotated JPEG and a transparent PNG generated from them, once with the website's decoder in a local headless Chromium and once with the CLI decoder, and prints how far apart they are under the app policy or the given one. `--export` also writes the six files, to repeat the check from a phone. The results are in [docs/evaluation.md](docs/evaluation.md#fingerprint-parity-between-the-website-and-the-cli-h35).

## Deployment

The public instance runs on fly.io as the app `ogproof-index`: one machine with 256 MB in `iad`, and a volume `ogproof_data` mounted at `/data` for the SQLite database. A single machine is required because SQLite does not replicate across volumes.

Every push to `main` deploys automatically once typecheck, tests and build pass: the `deploy` job in `.github/workflows/ci.yml` runs `flyctl deploy --remote-only --ha=false` with a deploy token stored as the `FLY_API_TOKEN` repository secret. Pull requests never deploy. A manual deploy uses the same flags:

```sh
fly deploy --app ogproof-index --ha=false
```

The `Dockerfile` builds the website in a first stage, then installs production dependencies only and runs the TypeScript sources with Node 24, serving `dist/` next to the API. The server is configured through environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | Listening port |
| `HOST` | `0.0.0.0` | Listening address |
| `OGPROOF_DB` | `data/ogproof.db` | SQLite database file |
| `OGPROOF_WEB_DIR` | unset | Built website to serve; without it the server answers the API only |

Each client may register 30 manifests and run 120 searches per minute; beyond that the server answers 429 with `Retry-After`. A background job retries failed OpenTimestamps submissions and upgrades pending proofs every 10 minutes. Routes, limits and timestamp handling are documented in [docs/server.md](docs/server.md).

## Standalone demos

Each file in `demos/` is a self-contained HTML page that runs the real code with no server or network access. Download it from GitHub ("Download raw file") and open it in a current browser. `npm run build:demo` regenerates them.

| Demo | What it shows |
| --- | --- |
| [h2-3-register.html](demos/h2-3-register.html) | The website in one file: register, export and verify bundles. Publish and search are disabled. |
| [h1-5-comparison.html](demos/h1-5-comparison.html) | Comparison of a reference and a copy with adjustable thresholds; no signatures ([docs](docs/comparison.md)) |
| [h1-4-fingerprints.html](demos/h1-4-fingerprints.html) | Global hash and per-region descriptors for any grid size, exportable as JSON ([docs](docs/fingerprints.md)) |
| [h1-3-normalization.html](demos/h1-3-normalization.html) | Orientation, alpha handling and normalization to 512 x 512 ([docs](docs/normalization.md)) |

To test the app demo, register a photo and download its bundle, then switch to **Check** and import that bundle. Compare the same photo, which shows no overlay controls, then an edited copy; try each view, shading strength, hold-to-hide, unassessable structure and region selection. Changing a tile value in the bundle must cause rejection and clear the previous result. The original photo is not needed for verification.

The demo photo set in [demos/photos/](demos/photos/) has all metadata removed. `original1.jpg` is the reference, `ia1.png` an AI-edited copy, and the `-compressed` files recompressed variants. `original1.jpg.ots` is an OpenTimestamps proof of the reference file.

## Architecture

A single TypeScript package with ES modules, imported through the aliases in `package.json` (`#contract`, `#engine`, `#registry`).

```
src/
  contract/   types for the six shared operations
  engine/     normalization, fingerprints, comparison
  registry/   canonical bytes, Merkle tree, keys, manifest, OpenTimestamps
  server/     index API over node:http and node:sqlite, static website
  web/        Register and Verify screens
  cli/        evaluation runner
scripts/      build helpers and the OpenTimestamps CLI
demos/        generated standalone demos and the demo photo set
```

Dependency rules:

1. `contract` imports nothing.
2. `engine` and `registry` import only `contract`, never each other.
3. `server` imports `contract` and `registry` to validate and timestamp manifests. It never imports `engine`.
4. `web` and `cli` are the only modules that combine others.

A single package avoids workspaces: Node does not strip types from files under `node_modules`, so linked workspace packages would need a build step.

| Operation | Purpose |
| --- | --- |
| `computeFingerprint` | Local image to global and regional descriptors |
| `createManifest` | Fingerprints to a signed registration, on the device |
| `registerManifest` | Submit an existing manifest and receive an acknowledgment |
| `searchManifests` | Find candidate references by global fingerprint |
| `verifyManifest` | Validate a reference and separately assess time evidence |
| `compareFingerprints` | Calculate visual differences per region |

The grid is part of the signed processing profile: 4 x 4 (16 regions), 8 x 8 (64, the baseline) or 16 x 16 (256). Each structure hash is 64 bits at every size. Registration and verification must use the same profile; a different grid is rejected, not converted.

## Documentation

| Document | Contents |
| --- | --- |
| [contract.md](docs/contract.md) | Shared contract: processing, comparison, validation, signed bytes, timestamp states and transport |
| [normalization.md](docs/normalization.md) | Image normalization and decoder integration |
| [fingerprints.md](docs/fingerprints.md) | Engine fingerprint functions and the browser decoder |
| [comparison.md](docs/comparison.md) | Comparison functions and limits |
| [opentimestamps.md](docs/opentimestamps.md) | Stamping, upgrading and timestamp states |
| [server.md](docs/server.md) | Index server routes, configuration, limits and deployment |
| [evaluation.md](docs/evaluation.md) | Evaluation dataset format and metrics |
| [h3-1-calibration.md](docs/h3-1-calibration.md) | Demo calibration data, decision and limits |
| [01-ogproof-unified-proposal.md](docs/01-ogproof-unified-proposal.md) | Reference design; takes precedence over the other design documents |
| [02](docs/02-ogproof-project-overview.md) to [07](docs/07-ogproof-mvp-diagram.excalidraw) | Problem statement, research landscape, algorithms, MVP summary, components and diagram |

### Deviations from the design

- The product is web only. The website replaces the mobile app described in the proposal; there is no automatic gallery registration.
- The grid is configurable (4 x 4, 8 x 8 or 16 x 16) instead of fixed at 64 regions.
- The comparison policy is not signed. [docs/contract.md](docs/contract.md) signs it in the manifest, requires verification and comparison to match it, and takes the search `maxDistance` from it. Here new manifests contain no policy, `createManifest` and `VerificationContext` take none, comparison results carry the policy that was applied, and search has its own cutoff. `SignedPayload.policy` is optional under the same `ogproof/v1` format and signature prefix, so earlier manifests verify unchanged. [docs/contract.md](docs/contract.md) and [docs/server.md](docs/server.md) still describe the signed policy. Builds from before this change require it and reject new manifests, so the website and index server must be updated together.
- With an imported bundle, the global threshold does not gate the regional comparison, because the reference was chosen explicitly. Search, `compareFingerprints` and the evaluation CLI still apply it.
- The demo photo set is committed in `demos/photos/` instead of living only in the shared folder.
- The website reports an exact fingerprint match as such. The comparison status defined in the contract, which the evaluation CLI reports, stays inconclusive for flat regions.

## License

[MIT](LICENSE)
