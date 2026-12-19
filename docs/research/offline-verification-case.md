# Offline verification case

As of 2026-12-19 · Andrea

The test every phase of the [roadmap](../../ROADMAP.md) is judged against. A signature embedded in an image counts as verified only if a verifier that shares nothing with the signer reaches the verdict from the file, the expected public key and a fixed public profile. Anything else the verifier needs is either part of the profile, recovered from the pixels, or a per-file registry under another name.

## Setup

Two processes, the signer and the verifier, share no memory, files, cache or network. The signer runs, writes the marked image and exits. The verifier starts later, in a clean directory, with the network disabled (for example `unshare --net` on Linux or a container without networking), and with read access only to the allowed inputs.

The case passes when the verifier reaches the expected verdict for every control that applies to its carrier. Phase 1 implements it for the lossless least-significant-bit control ([#49](https://github.com/KyraLabs/ogproof/issues/49)) and phase 4 for the robust watermark ([#72](https://github.com/KyraLabs/ogproof/issues/72)); the [controls](#controls) are split accordingly.

## Allowed inputs

| Input | Size | Per file | Obtained from |
| --- | --- | --- | --- |
| The received image `y`, as bytes | Any | Yes | The person who wants to verify it |
| The expected public key `pk` | 66,576 bytes (OV-Is-pkc) | No, one per signer | Out of band: the signer's website, profile or a directory, fetched before going offline |
| The public profile | Fixed | No, one per profile version | Installed with the verifier |
| The verifier software | Fixed | No | Installed |

The profile is identical for every file under it. It contains:

- Profile identifier and domain tag.
- Decoding rules: accepted formats, whether metadata such as EXIF orientation is applied, colour conversion.
- Watermark extractor weights, identified by digest, and the position and order of the 1024 bits.
- Error-correcting code: binary primitive narrow-sense BCH, length 1023, `t = 25`, generator polynomial, and which position stays outside the block.
- Payload layout: offsets and lengths of every field in the 778 protected bits.
- Fingerprint model weights, identified by digest, and its preprocessing.
- Quantization rule, including any random hyperplanes, generated from a seed fixed in the profile.
- Signature algorithm and parameter set.

A profile with a table of per-image values would be a registry. Any value that differs between two images signed under the same profile is file-specific and has to come from the pixels of `y`.

## Forbidden data

The verifier must reach its verdict without any of these:

- A reference copy of the original image `x` or of the marked file `x'`. The received `y` may be byte-identical to `x'`, or recompressed, resized or cropped; what is forbidden is a second copy to compare it against.
- Any per-file database, index or manifest, including the MVP index server.
- The signer's cache: the fingerprint, the quantized string `h`, fuzzy-extractor helper data, per-file seeds or intermediate files.
- Metadata needed to rebuild the mark or the message: EXIF, XMP, C2PA manifests, the file name, sidecar files. Metadata is removed by ordinary redistribution, so a verdict that depends on it fails exactly when it is needed.
- The secret key.
- Network access, including key servers and timestamp calendars.
- Results of earlier verifications.

## Example

Alice signs a photo under profile `ogproof-research/test-0` and posts it. Bob receives a JPEG re-encoded by a messaging app and Alice's public key, which he fetched from her website the day before.

The signer, under variant C (fixed public quantization, no per-file data):

1. Decodes `x` with the profile's decoding rules and computes the fingerprint `e = E(x)`.
2. Quantizes `e` with the profile's fixed rule into the string `h`.
3. Computes `m = Hash(domain tag ‖ h)`, as in the [current design](overview.md#current-design), and the UOV signature `σ = s ‖ salt`: a 640-bit solution and a 128-bit salt, 768 bits in total.
4. Fills the 778 protected bits with `σ` followed by 10 zero bits, adds 245 BCH parity bits, leaves position 1023 unused, and embeds the 1024 bits with the watermark model.
5. Writes `x'` and exits. Nothing else is kept or published.

The exact serialization of `m`, including how the profile is bound to it, is decided in [#35](https://github.com/KyraLabs/ogproof/issues/35).

The verifier, offline:

1. Decodes `y` with the same decoding rules.
2. Extracts the 1024 bit scores, turns them into bits and takes the 1023-bit block.
3. Decodes BCH. If decoding fails, or the 10 padding bits are not zero, the verdict is **no readable mark** and verification stops.
4. Reads `σ` from the first 768 bits.
5. Computes `E(y)`, quantizes it into `h'` and rebuilds `m' = Hash(domain tag ‖ h')`.
6. Checks `UOV.Verify(pk, m', σ)`.

Verdicts:

| Verdict | Condition |
| --- | --- |
| No readable mark | BCH decoding fails or the padding is not zero |
| Signature does not match this key and content | The payload decodes, but `UOV.Verify` fails |
| Signed by the holder of `pk` | `UOV.Verify` succeeds |

The last verdict means: the holder of the secret key for `pk` signed a content representation equal to the one recomputed from `y` under this profile. It says nothing about when the image was signed, whether it was edited before signing, or who created it. "No readable mark" never means the image is fake. Separating "does not match this key" from "does not match this content" needs more information than the mark carries; how the states are reported is defined in [#37](https://github.com/KyraLabs/ogproof/issues/37).

## Controls

Common to every carrier:

| Input to the verifier | Expected verdict |
| --- | --- |
| `y` byte-identical to `x'`, with `pk` | Signed by the holder of `pk` |
| `y` byte-identical to `x'`, with another signer's key | Does not match |
| The mark of `x'` transplanted onto an unrelated image | Does not match, because `h'` differs |
| `x'` with metadata stripped | Same verdict as with metadata |

Lossless control, phase 1. The control has no error-correcting code, so it cannot tell an absent mark from a damaged one; its rejections are the ones defined in [#50](https://github.com/KyraLabs/ogproof/issues/50), and "does not match" above reads as invalid signature:

| Input to the verifier | Expected verdict |
| --- | --- |
| The original `x`, never marked, as PNG | Invalid signature: the reserved bits hold arbitrary values |
| `x'` re-encoded as JPEG at quality 90 | Unsupported format |
| `x'` with one reserved bit flipped | Invalid signature |
| `x'` truncated | Read failure |

Robust watermark, phase 4:

| Input to the verifier | Expected verdict |
| --- | --- |
| The original `x`, never marked | No readable mark |
| `x'` after each transformation of the matrix ([#40](https://github.com/KyraLabs/ogproof/issues/40)), with `pk` | Signed, within the success rate agreed in [#38](https://github.com/KyraLabs/ogproof/issues/38) |
| `x'` with one payload bit beyond the correction capacity flipped | No readable mark, or does not match; never signed |

## Where every file-specific bit comes from

The signing process has exited. Each datum the verifier uses that differs between images is listed with its source.

| Datum | Size | Source in the verifier | Status |
| --- | ---: | --- | --- |
| UOV solution `s` | 640 bits | Watermark payload | Resolved, if the channel recovers it ([#55](https://github.com/KyraLabs/ogproof/issues/55)) |
| UOV salt | 128 bits | Watermark payload | Resolved, same condition |
| BCH parity | 245 bits | Watermark | Resolved |
| Padding | 10 bits | Watermark, fixed to zero | Resolved; layout decided in [#35](https://github.com/KyraLabs/ogproof/issues/35) |
| Content string `h`, variant C | Profile-defined | Recomputed from the pixels of `y` | **Unresolved:** it holds only if quantization gives bit-identical output after marking and redistribution ([#65](https://github.com/KyraLabs/ogproof/issues/65)) |
| Reference descriptor, variant A | Tens to hundreds of bits | Must travel in the mark | **Unresolved:** no room in a single block ([#63](https://github.com/KyraLabs/ogproof/issues/63), [#60](https://github.com/KyraLabs/ogproof/issues/60)) |
| Fuzzy-extractor helper data, variant B | `n` or `n − k` bits | Must travel in the mark | **Unresolved:** exceeds the 10 spare bits ([#64](https://github.com/KyraLabs/ogproof/issues/64), [#60](https://github.com/KyraLabs/ogproof/issues/60)) |
| Quantization seed | — | Fixed in the profile | Resolved by rule: a per-file seed is forbidden |
| Which key to use | — | Given to the verifier as the expected key | Resolved for this case; there is no room for a key identifier in the mark, and searching a directory is out of scope |
| Which profile to use | — | Implicit: the verifier knows the profile in advance | Resolved for one profile; several coexisting profiles are open ([#37](https://github.com/KyraLabs/ogproof/issues/37)) |
| Orientation and colour profile | — | Decoding rules in the profile, applied to the stored pixels | Resolved by rule, if the fingerprint does not depend on metadata that redistribution removes ([#61](https://github.com/KyraLabs/ogproof/issues/61)) |
| Signing time | — | None | Not claimed |

## What follows

- Variant C is the only one that passes this case in a single block, and only if its open condition holds.
- Variants A and B pass only if the mark carries more than one block, which is the region pilot ([#60](https://github.com/KyraLabs/ogproof/issues/60)).
- Until the UOV implementation is validated ([#46](https://github.com/KyraLabs/ogproof/issues/46)), any run of this case is labelled as an ML-DSA control.
