# ogproof

Register compact fingerprints of photos and highlight differences when a copy
appears, without uploading or storing the original image on the service.

## Current status

H1.2 defines the shared contract. This repository currently contains documentation
and TypeScript types, not a working app, image detector, server, or verifier.
Detection quality and thresholds still need to be measured with real images.

- [Shared TypeScript contract](packages/core/src/contracts.ts)
- [Protocol, validation rules, and exact signed bytes](docs/contract.md)

## Intended flow

1. A mobile companion processes photos locally. The first integration uses manual
   selection; automatic registration of new gallery photos follows on one mobile
   platform.
2. A shared image module computes a global fingerprint and regional structure/color
   descriptors using a configurable square grid (initial baseline: 8 × 8 regions).
3. The device creates a Merkle commitment and signs a portable manifest with
   ML-DSA-44. Only the manifest reaches the server.
4. The server acknowledges registration, indexes the global fingerprint, and
   manages OpenTimestamps evidence separately.
5. A browser processes a query image locally and requests candidate manifests.
6. The browser checks each reference and compares descriptors, then highlights
   regions on the query image. A downloaded manifest can bypass the search index.

The UI keeps **visual assessment**, **manifest integrity/signature**, and
**timestamp verification** separate. A valid signature does not establish that a
visual match is correct. The signer is identified by a key, not automatically by
the photographer's identity.

## Shared operations

| Operation | Purpose | Owner |
| --- | --- | --- |
| `computeFingerprint` | Local image to global and regional descriptors | Jota / Coder 1 |
| `createManifest` | Fingerprints to a signed registration, on the device | Andrea / Coder 2 |
| `registerManifest` | Submit an existing manifest and receive an acknowledgment | Andrea / Coder 2 |
| `searchManifests` | Find candidate references by global fingerprint | Andrea / Coder 2 |
| `verifyManifest` | Validate a reference and separately assess time evidence | Andrea / Coder 2 |
| `compareFingerprints` | Calculate visual differences and normalized region boxes | Jota / Coder 1 |

Coder 1 owns the image module and mobile integration. Coder 2 owns the manifest,
server, and browser UI. Evaluation maintains reproducible image variants and
reports failures. Photography and product research provide images, document edits,
and prepare the demonstration.

## Contract check

The types have no runtime dependencies and do not require browser-specific types.
With Node.js and npm installed, run:

```sh
npm exec --yes --package=typescript@5.9.3 -- tsc --noEmit --strict --exactOptionalPropertyTypes --noUncheckedIndexedAccess --target ES2022 --module ESNext --moduleResolution Bundler --lib ES2022 packages/core/src/contracts.ts
```

This downloads the pinned compiler when needed and checks the TypeScript contract.
It does not test image detection, cryptography, networking, or a running product.

## First integration

The signed processing profile chooses `grid.size`: **4, 8, or 16** rows and columns.
On the fixed 512 × 512 normalized image, these produce 16, 64, or 256 regions of
128 × 128, 64 × 64, or 32 × 32 pixels respectively. Tile counts and overlay boxes
are derived from that size. Each structure hash remains **64 bits** at every size.
Registration and comparison must use the same grid; changing it requires new
reference fingerprints. Calibration must evaluate the selected grid and thresholds
together.

Agree on the contract, choose the demo phone and supported image decoder, and
implement the six operations against these types. First connect manual image
selection to a real registration, lookup, and regional comparison. Then calibrate
with one group of photos, evaluate on separate photos, and connect automatic entry.

The final demo uses one supported processing profile and comparison policy.
Thresholds are calibrated rather than supplied as defaults here. A changed profile
or policy requires new demo references; earlier experimental formats are explicitly
unsupported.

## Scope and limits

- The initial comparison assumes the same framing, allowing resize and recompression.
  Crop, perspective alignment, rotation, and mirroring are outside the first profile.
- Regions are highlighted on the query image. There is no reconstruction or
  before/after view of the original.
- Fingerprints can leak information; retaining descriptors is not a guarantee of
  complete visual privacy.
- A record does not prove the image was unedited before registration or depicts a
  true event. The system does not identify who made a later edit.
- Search can miss references or return wrong candidates. No match means
  "No matching record found," not "unregistered" or "authentic."
- Timestamp confirmation is independent of registration and can remain pending.
  It establishes prior existence, not capture time or authorship.
- Independent verification can bypass the index, but checking Bitcoin evidence
  still requires the necessary chain data and verification context.

## License

[MIT](LICENSE).
