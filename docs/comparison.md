# H1.5 - Comparison

Implements `structure-or-color-v1` from [contract.md](contract.md), section 3.
The engine is pure and contains no threshold values.

## Functions (`#engine`)

- `compareFingerprints({ query, reference, policy })` is the contract operation.
  `reference` must be a `VerifiedReference` produced by registry verification.
  That is a TypeScript convention: this function verifies no signature, Merkle
  root, id or timestamp. It checks the shapes it uses, the supported profile
  and equal profiles. `policy` is the verifier's own: a policy signed by an
  older manifest is never applied. Every result, including an inspection,
  carries a copy of the applied `policy`.
- `compareVisualOnly({ query, reference, policy })` compares two
  `FingerprintSet` values under an explicit policy. It establishes no
  provenance, signature, timestamp, or eligibility beyond the visual global
  threshold. The contract operation delegates to it.
- `inspectRegions({ query, reference, policy })` is for a verified reference the
  user chose explicitly, as on the web app's Verify screen. It has the same
  preconditions as `compareFingerprints` but measures every region at any global
  distance, returning `globalDistance` and `exceedsGlobalThreshold` as context.
  Each region adds `structureReliable` (both luminance variances above the flat
  threshold, even when color already settles the status) and `exceeds`, which
  says whether the structure, mean color and std color values are above their
  thresholds. It is an engine operation, not part of the shared contract.
  Its `fingerprintsEqual` flag is computed on the device and means that every
  descriptor equals the reference's, global hash included; it implies no file or
  pixel identity and does not change the policy status.
- `validateFingerprintSet` and `validatePolicy` check unknown input.

Errors: `invalid_fingerprint` for malformed descriptors, `unsupported_profile`
for unsupported or different profiles (including grids), `unsupported_policy`
for unsupported or out-of-range policies, and `invalid_manifest` when no
verified reference is given. Unexpected fields are rejected.

## Demo reference file

The demo imports and exports a raw `FingerprintSet` as JSON, the same shape the
H1.4 fingerprint demo downloads. Imports are checked with
`validateFingerprintSet`, so signed manifests and other JSON are rejected. The
file is UNSIGNED, as its exported name says: anyone can edit it.

## Manual check

Open [demos/h1-5-comparison.html](../demos/h1-5-comparison.html) in a current
browser, or run `npm run dev` and open
http://localhost:5173/demos/comparison-demo.html.

1. Keep the 8 x 8 grid and choose a textured photo as the reference. The file
   input empties, only the global hash and grid are shown, and the grid locks.
2. Choose the same file as the copy. Expect global distance 0 and no red boxes.
   Flat areas, if any, are gray and make the result inconclusive.
3. Paint a high-contrast patch over a small area in an editor, save and choose
   that copy. Expect red boxes over the patched regions only.
4. Raise and lower the thresholds; the result updates without reselecting files.
5. Set the candidate limit to 0 and choose a visibly different copy. Expect
   "Outside candidate threshold" and no boxes.
6. Export the reference, clear it, import the JSON and repeat step 3. The grid
   locks to the value in the file.
7. Import JSON that is not a fingerprint set, for example `package.json`.
   Expect an error.
8. Try a recompressed or resized copy and a cropped copy. Record what happens;
   crops shift content between regions and are out of scope.

## Limits

- The demo's initial regional thresholds are the app's demo calibration
  ([h3-1-calibration.md](h3-1-calibration.md)), from a small set with no held-out data.
- Detection quality has not been measured beyond that set. Small or subtle changes
  can be missed, and recompression or color processing can produce differences.
- Same framing is assumed: no crop, rotation, perspective or mirroring.
- Descriptors are not guaranteed to match across browsers, so a reference
  exported in one browser may differ slightly from a copy processed in another.
