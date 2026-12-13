# H1.2 — Shared contract

This document defines the first implementation contract. Public TypeScript shapes
live in [contracts.ts](../packages/core/src/contracts.ts). The functions are not
implemented yet. Threshold calibration, image-quality evaluation, and runtime
validation follow in their respective tasks.

## 1. Boundaries and ownership

| Operation | Owner | Input | Output |
| --- | --- | --- | --- |
| `computeFingerprint` | Coder 1 | Local image bytes and profile | `FingerprintSet` |
| `createManifest` | Coder 2, local | Fingerprints, policy, signer, optional claimed time | `Manifest` |
| `registerManifest` | Coder 2 | Already constructed manifest | `RegistrationReceipt` |
| `searchManifests` | Coder 2 | Global hash, profile, limits | `SearchResponse` |
| `verifyManifest` | Coder 2, local | Untrusted manifest, optional proof, trusted context | `ManifestVerification` |
| `compareFingerprints` | Coder 1 | Query, verified reference, trusted policy | `ComparisonResult` |

All return `Result<T>`; all except the pure comparator are asynchronous. A network
failure is an error, not a successful empty search. Expected errors use the declared
codes. Error messages contain diagnostics, never private keys or image bytes.

Images, decoder buffers, and signing capabilities stay on the device. The browser
and phone use one fingerprint implementation. There is no requirement to implement
all six ports in one class or package runtime.

## 2. Processing profile: `ogproof-image`, version 1

All profile fields are explicit and signed. Only the exact locally supported
configuration is accepted; matching `id` and `version` alone is insufficient.
The shared implementation accepts `grid.size` values 4, 8, and 16. This is the
number of rows and columns, not pixels per tile or hash length. Experiment with
these configurations, then select one grid and calibrate its policy for the demo.
Other experimental configurations are outside that deployment's eligibility
boundary; the verifier does not silently resize or translate stored descriptors.

### Decode and normalize

1. Validate the encoded input and decode to 8-bit sRGB channels. The demo phone
   determines the supported decoder and file formats; unsupported formats return
   `unsupported_image_format`. The optional MIME type is a hint, not authority.
2. Apply EXIF orientation exactly once. Respect a decoder that has already applied
   it. Images without an orientation tag use their decoded orientation.
3. Composite alpha onto white in sRGB byte space. For channel C and alpha A in
   [0, 255], use `round((C * A + 255 * (255 - A)) / 255)`.
4. Resize RGB to 512 × 512 using `area-average-v1`, stretching without cropping.
   Each destination pixel covers its mapped rectangular footprint in source
   coordinates. Treat source pixels as unit squares, weight each source value by
   overlap area, divide by total footprint area, and round each output channel.
   Use source order top-to-bottom, left-to-right; add no sharpening or gamma change.
5. Derive luminance from normalized RGB with `rec601-integer-v1`:
   `floor((77 * R + 150 * G + 29 * B + 128) / 256)`.

Here and below, `round(x)` for these nonnegative quantities is `floor(x + 0.5)`.
Use JavaScript number arithmetic; reject nonfinite values. A shared resize routine
does not guarantee identical decoders. H3.5 checks real phone/browser results,
including orientation and transparency.

### Hashes, tiles, and color

`dhash64-v1` area-resizes a luminance raster to 9 × 8, rounding each sample. For
each row, compare sample x to x + 1 for x = 0..7: emit 1 when the left value is
strictly greater, otherwise 0. Traverse row-major. The first comparison is the most
significant bit. Serialize exactly 16 lowercase hex characters, preserving zeros.

The global hash uses the entire 512 × 512 luminance raster. Let `g = grid.size`.
Tiles form a `g × g` grid; tile i has row `floor(i / g)` and column `i % g`.
Each tile covers `(512 / g) × (512 / g)` normalized pixels, with no overlap or
padding. Its top-left pixel is `(column * 512 / g, row * 512 / g)`.

| `grid.size` | Regions | Pixels per region |
| --- | --- | --- |
| 4 | 16 | 128 × 128 |
| 8 (initial baseline) | 64 | 64 × 64 |
| 16 | 256 | 32 × 32 |

Finer grids provide smaller highlight boxes; their detection quality and stability
under recompression must be measured. Hash length remains 64 bits for every grid.
Each tile contains:

- `index`: integer 0..`g * g - 1`, equal to its array position.
- `structureHash`: dHash64 of that tile's luminance raster.
- `meanRgb`: per-channel means of normalized RGB, rounded to integers.
- `stdRgb`: per-channel population standard deviations, using unrounded means,
  then rounded to integers.
- `lumaVariance`: population variance of integer luminance, using its unrounded
  mean; retain the finite number without additional decimal rounding.

Population variance is `sum((value - mean)^2) / N`, in row-major accumulation
order. RGB tuple components are integers in [0, 255]; luminance variance lies in
[0, 16256.25]. A descriptor is not a reconstructed image. It can still reveal
information about the source; no absolute privacy claim follows from compactness.

## 3. Comparison policy

The policy has an ID, positive integer version, rule identifier, and numerical
thresholds. H1.2 defines units and decision semantics but supplies no defaults.
H3.1 chooses values from calibration data and evaluates with separate photos.

| Field | Unit and range |
| --- | --- |
| `globalMaxHamming` | Integer bits, 0..64 |
| `structureMaxHamming` | Integer bits, 0..64 |
| `meanColorMaxDelta` | Finite RGB byte units, 0..255 |
| `stdColorMaxDelta` | Finite RGB byte units, 0..255 |
| `flatVarianceThreshold` | Finite squared luminance units, 0..16256.25 |

The policy is signed, but the verifier uses a trusted local configuration and
requires complete equality with it. A record cannot make itself acceptable by
choosing permissive thresholds. The initial product supports one configuration;
changed rule semantics or values require a new policy version and new demo records.

### `structure-or-color-v1`

Validate the query, reference, and supplied policy. The query profile must equal
the reference profile, and the policy must equal the verified reference's policy.
Recompute global Hamming distance locally. A distance above `globalMaxHamming`
returns `outside_threshold` with `visual: null`; no edit map is presented.

For each eligible pair's tiles:

1. Compute structure Hamming distance, maximum absolute channel difference of
   `meanRgb`, and maximum absolute channel difference of `stdRgb`.
2. If mean-color distance exceeds `meanColorMaxDelta` or std-color distance exceeds
   `stdColorMaxDelta`, return `difference_detected` for the tile.
3. Otherwise, structure is usable when both tiles have variance strictly greater
   than `flatVarianceThreshold`. If usable, return `difference_detected` when
   structure distance exceeds `structureMaxHamming`, else `no_difference_detected`.
4. If structure is not usable and color did not trigger, return `inconclusive`.

Thus a flat region retains its color/variation signals. New texture can trigger
the std-color comparison. Exact flat tiles may remain inconclusive, but must not
be labeled different merely because their structure bits are unreliable.

Return all `g * g` regions with separate distances and normalized boxes, where
`g` is the common profile's `grid.size`:

```text
x = (index % g) / g
y = floor(index / g) / g
width = height = 1 / g
```

Coordinates refer to the EXIF-oriented query image shown by the UI. No cropping,
translation search, rotation, or homography is applied in this profile.

Aggregate to `differences_detected` when at least one region differs, retaining
inconclusive regions. Otherwise return `inconclusive` if any region is inconclusive;
only return `no_differences_detected` when all regions have that status. The global
threshold establishes approximate candidate eligibility, never common-origin proof.

The UI handles no candidates and multiple plausible candidates separately. It must
not silently turn the nearest result into a certain match. Server-reported distances
are advisory. A downloaded or explicitly selected reference can be compared directly.

## 4. Manifest and canonical bytes

The immutable manifest contains `registrationId`, `payload`, `tiles`, and
`signature`. Its signed payload contains exactly the fields in `SignedPayload`.
Optional `claimedAt` is omitted when absent and, when present, has the exact UTC
format `YYYY-MM-DDTHH:mm:ss.sssZ`. It remains a device declaration even when signed.

Public keys and signatures use canonical, unpadded base64url. ML-DSA-44 public keys
decode to 1,312 bytes; signatures decode to 2,420 bytes. SHA-256 values are 64
lowercase hex characters. Fingerprints are 16 lowercase hex characters. Private
keys and seeds are never part of these objects.

Use UTF-8 JSON Canonicalization Scheme (JCS) bytes under
[RFC 8785](https://www.rfc-editor.org/rfc/rfc8785). This includes recursive sorting
and specified primitive serialization, not just stripping spaces. Reject duplicate
JSON keys at ingestion before ordinary parsing loses them. Reject unexpected fields
in versioned signed structures, wrong types, null instead of omitted optionals,
nonfinite numbers, invalid encodings, bad counts, and unsupported versions. Types
are not runtime validators. Do not silently drop or coerce fields before verification.

### Merkle commitment

```text
leaf[i] = SHA256(0x00 || UTF8(JCS(tile[i])))
node    = SHA256(0x01 || leftHashBytes || rightHashBytes)
```

There are exactly `grid.size * grid.size` leaves (16, 64, or 256), ordered by index
with no duplication or omission. At each level, pair adjacent nodes left-to-right
until one root remains. All supported counts are powers of two; no padding is used.
Each leaf includes every field of `TileDescriptor`, including color and variance.
Internal nodes concatenate raw 32-byte child hashes. Encode the resulting root as
lowercase hex in the payload. The domain-separation convention comes from
[RFC 6962 section 2.1](https://www.rfc-editor.org/rfc/rfc6962#section-2.1).
This is a per-image tree, not a transparency log or a complete CT implementation.

### Signature and registration ID

```text
signatureMessage = UTF8("ogproof/manifest/v1\n") || UTF8(JCS(payload))
signatureBytes   = ML-DSA-44.sign(signatureMessage, localPrivateKey)
signature        = base64urlWithoutPadding(signatureBytes)
signedEnvelope   = { payload, signature }
registrationId   = lowercaseHex(SHA256(UTF8(JCS(signedEnvelope))))
```

The prefix ends with one LF byte. Use pure ML-DSA-44 with an empty algorithm context;
the prefix is part of the message, not the algorithm context. The signing adapter
must use the exact parameter order of its library. See
[NIST FIPS 204](https://csrc.nist.gov/pubs/fips/204/final).

The ID excludes its own field. Descriptors are already committed through the root.
The ID identifies a signed registration, not a photo or person. Signing again may
produce a different signature and ID. Persist the constructed manifest before
submission, and reuse it unchanged for retries. `createManifest` validates its input
and checks that the produced signature matches the supplied public key.

## 5. Verification and timestamp evidence

`verifyManifest` accepts untrusted data, not a pretrusted `Manifest`. Validate the
schema and exact supported profile/policy, recompute the root, verify the signature,
and recompute the ID. Only success produces `VerifiedReference`. That type is an
in-process contract, not an unforgeable capability. Never accept a network object's
`integrity: "valid"` as proof or cast an unverified candidate into that type.

Structural, unsupported-profile/policy, root, signature, and ID failures return a
typed error and no reference. Independently, timestamp checking returns one of:

| State | Meaning |
| --- | --- |
| `pending` | Evidence is bound to this digest but anchoring is still pending |
| `confirmed` | The local verifier checked the digest and Bitcoin evidence |
| `error` | Malformed/mismatched evidence or a failed cryptographic proof |
| `not_checked` | No evidence or the required verification context is unavailable |

A successful manifest check can therefore coexist with a timestamp error or pending
proof. Neither suppresses valid regional comparison results. Missing proof uses
`not_checked/no_evidence`; absent callback or unavailable chain data uses
`not_checked/verification_unavailable`. Validate evidence shape locally. The callback
checks digest binding and chain evidence; a transport failure maps to unavailable,
not cryptographic invalidity. An invalid proof must never be reported as confirmed.

OpenTimestamps evidence is separate from the manifest:

```text
TimestampEvidence = { format: "opentimestamps", proof: base64url(.ots bytes) }
ManifestBundle    = { manifest, timestampEvidence? }
```

The expected SHA-256 digest is the decoded 32-byte `registrationId`. If an OTS API
accepts a precomputed digest, provide those bytes. If it hashes a supplied message,
provide `UTF8(JCS(signedEnvelope))`. Do not hash the hex text or accidentally hash
the digest again. Upgrading the proof changes external evidence only.

A locally confirmed result includes the checked block height, hash, and UTC block
time. The verification adapter checks the required chain context, not merely a
server's reported status. A timestamp establishes prior existence of the committed
signed envelope; it does not establish capture time, real-world truth, or authorship.
See [OpenTimestamps](https://opentimestamps.org/#how-it-works).

## 6. Minimal transport and retries

`registerManifest` and `searchManifests` are client ports over these initial routes:

| Route | Input | Successful JSON result |
| --- | --- | --- |
| `POST /manifests` | `Manifest` body | `Result<RegistrationReceipt>`; HTTP 201 for created, 200 for already existing |
| `GET /search` | `globalHash`, `profileId`, `profileVersion`, `gridSize`, `maxDistance`, `limit` | `Result<SearchResponse>`; HTTP 200 |

`limit` is an integer from 1 to 20. Query numbers are base-10 strings on the wire.
Validate the request and response envelopes. HTTP errors use the `ok: false` result
where possible; missing/nonconforming responses map to `invalid_response`, while
transport failure maps to `network_error`. Validation failures use 400 and typed
errors. Do not confuse malformed queries or failed requests with empty results.

The server validates manifests before storing them, but clients still verify every
candidate. Search filters by `profileId`, `profileVersion`, and `gridSize`; all other
profile fields are fixed by this version. Clients still check the full profile.
Search sorts by ascending Hamming distance
(registration ID lexicographically for ties), applies the distance bound, and returns
at most `limit` candidates. It reports whether eligible results were truncated. None
of those claims is trusted as a proof of completeness or correct visual matching.

The receipt's ID must equal the submitted manifest's ID. Only server acknowledgment
moves the local queue from pending to registered. `reportedTimestamp` is advisory;
it is not `VerifiedTimestamp`. The UI cannot promote a server report to locally
confirmed evidence. `receivedAt` is server metadata, not a trusted timestamp.

Sending the same valid manifest again returns `already_exists` and does not append
another record. Reuse the originally stored receipt's `receivedAt`. A server must
validate a retry as well; an existing ID does not excuse invalid submitted contents.

An offline queue persists the constructed manifest, including its original signature
and claimed time. Edits to an already registered gallery asset do not overwrite the
first processed reference. That reference is the version first processed, not proof
of trusted capture. The portable bundle can bypass search; no promise is made that
Bitcoin verification works without the required chain data.

## 7. Implementation acceptance checks

These are requirements for the following tasks, not tests already passing:

- Exact image input repeated through the same pipeline produces identical descriptors.
- Real phone/browser fixtures check orientation, color handling, and transparency.
- Each supported grid produces exactly `grid.size ** 2` tiles and overlay boxes
  covering the query once. Different query/reference grids are rejected, not coerced.
- Exact comparisons produce no differing regions; flat regions may be inconclusive.
- Changing a tile's index, structure, color, or variance breaks the root commitment.
- Changing any signed profile, policy, global hash, signer field, or claimed time
  invalidates the reference. Unsupported parameters are rejected explicitly.
- Altered signatures and IDs are rejected. Duplicate/missing/out-of-order tiles are
  rejected before use. A signed payload alone cannot substitute for a full manifest.
- A proof for another registration cannot confirm this one; missing chain access
  does not masquerade as invalid signature or confirmed timestamp.
- Retrying the persisted manifest gives the same ID and a single stored record.
- Unrelated and ambiguous candidates do not become certain provenance matches.
- Recompressed, resized, color-edited, and content-edited images are measured on
  calibration and separate evaluation sets. This contract claims no measured accuracy.
