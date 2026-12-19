# Message layout

As of 2026-12-19 · Andrea

Every bit the verifier needs, for each way of binding the signature to the content, laid out against the measured capacity of the watermark before any code or model is chosen. The test the layouts must pass is the [offline verification case](offline-verification-case.md): whatever differs between two images and is not recomputed from the pixels has to travel in the mark.

## Parameters

| Parameter | Value | Source |
| --- | --- | --- |
| Raw watermark capacity | 1024 bits per message | Chunky Seal |
| Outer code | Binary primitive narrow-sense BCH, length 1023 | [Bit budget](uov-signature.md#bit-budget-in-the-watermark) |
| Protected payload `k` | 778 bits at `t = 25`, 828 bits at `t = 20` | Same |
| Signature | uov-Is: 640-bit solution `s` and 128-bit salt, 768 bits | [UOV](uov-signature.md#parameters-and-sizes) |
| Unused position | 1 bit, position 1023, outside the BCH block | Same |

The fit condition for every layout is:

```text
signature_bits + content_bits + helper_bits + framing_bits + padding_bits <= k
```

`content_bits` and `helper_bits` count only what travels in the mark. A field the verifier recomputes from the pixels costs no capacity.

## Two codes, two budgets

The **inner code** belongs to the content representation. It absorbs the noise between the fingerprint of the signed image and the fingerprint of the received copy. In variant B its parity is the helper data, `n − k_in` bits for a syndrome construction over an `n`-bit fingerprint, and it has to travel in the mark.

The **outer code** belongs to the channel. It corrects bits the watermark extractor reads wrongly. Its parity, 245 bits at `t = 25`, protects everything in the payload, including the inner code's helper data.

The two are sized independently. Spending capacity on one leaves less for the other: every helper bit comes out of the 778 protected bits, and lowering `t` to make room weakens the channel.

## Conventions

These apply to every layout below.

- **Bit order.** Payload bit `i` is bit `7 − (i mod 8)` of byte `⌊i / 8⌋` of the serialized field, most significant bit first. Fields are concatenated in the order listed, with no separators.
- **Codeword.** The 1023-bit codeword is the payload followed by the outer parity, in message positions 0 to 1022 of the watermark. Mapping a codec's internal polynomial convention onto these positions is part of the codec validation ([#36](https://github.com/KyraLabs/ogproof/issues/36), [#57](https://github.com/KyraLabs/ogproof/issues/57)).
- **Payload padding.** Every padding bit in the payload is zero, is not signed, and is checked by the verifier. A nonzero padding bit is reported as no readable mark. It is distinct from the byte alignment inside the [signed message](#signed-message), which never travels.
- **Framing.** The profile is known to the verifier in advance, so no version, profile or key identifier travels in the mark. Any such field would come out of the spare bits.
- **Unused position.** Position 1023 is written as zero and ignored when reading.

## Signed message

The signature does not cover the raw payload. It covers a message that binds the profile and the content:

```text
m = SHA-256( len(DST) || DST || profile_digest || field_1 || ... || field_n )
field = bit_length as u16 big-endian || bits packed MSB first, zero-padded to a whole byte
```

| Element | Size | Value |
| --- | --- | --- |
| `len(DST)` | 1 byte | Length of `DST` |
| `DST` | 28 bytes | `ogproof-research/embedded/v0`, ASCII |
| `profile_digest` | 32 bytes | SHA-256 of the canonical profile file ([#37](https://github.com/KyraLabs/ogproof/issues/37)) |
| `field_i` | Per variant | The signed content fields listed in each variant, in that order |

The zero bits that align a field to a whole byte are **serialization alignment**: they are part of the hash input, so the signature covers them, and they never travel in the mark. They are not payload padding.

The profile digest binds every parameter that is not in the mark: models, quantization seed, code parameters, field lengths and the variant itself. The bit-length prefix keeps the encoding unambiguous if a future profile changes a field length. UOV hashes `m` again with the salt; the outer SHA-256 keeps the signed input at 32 bytes and identical for the ML-DSA control.

The signed message never travels. The verifier rebuilds it from the profile, the fields in the mark and the fields it recomputes.

## Variant C: fixed quantization

No per-file data. The fingerprint of the received image is quantized with a rule fixed in the profile and must come out bit-identical to the signed one.

Signed fields: `h`, the `n_h`-bit quantized fingerprint, recomputed by the verifier.

### Single block

| Bits | Field | Origin | Size | Signed | Stored |
| --- | --- | --- | ---: | --- | --- |
| 0–639 | UOV solution `s` | Signer | 640 | No, it is the signature | Mark |
| 640–767 | UOV salt | Signer, random | 128 | Input to UOV's hash | Mark |
| 768–777 | Padding | Zero | 10 | No | Mark, checked |
| 778–1022 | Outer parity | BCH encoder | 245 | No | Mark |
| 1023 | Unused | Zero | 1 | No | Mark, ignored |
| — | `h` | Recomputed from the pixels | `n_h` | Yes | Not stored |

`768 + 0 + 0 + 0 + 10 = 778 ≤ 778`. **Fits, with 10 spare bits.** Its open condition is bit-identical quantization after marking and redistribution ([#65](https://github.com/KyraLabs/ogproof/issues/65)).

### Regions

The payload is repeated: every region carries the whole signature, and any one readable region is enough. See [region layout](#region-layout) for the per-region fields. With a 2-bit region index, each region holds `768 + 2 = 770` bits and 8 spare bits.

Regions add no capacity to variant C, only redundancy against cropping.

## Variant A: signed descriptor

A compact descriptor `d` of the reference image travels with the signature. The verifier computes `d'` from the received image and accepts if the signature is valid over `d` and the distance between `d` and `d'` is within a threshold fixed in the profile.

Signed fields: `d`, `D` bits, carried in the mark.

### Single block

| Bits | Field | Origin | Size | Signed | Stored |
| --- | --- | --- | ---: | --- | --- |
| 0–767 | UOV signature `s ‖ salt` | Signer | 768 | No | Mark |
| 768–(767 + D) | Descriptor `d` | Fingerprint of the signed image | `D` | Yes | Mark |
| Rest of the payload | Padding | Zero | `778 − 768 − D` | No | Mark, checked |
| 778–1022 | Outer parity | BCH encoder | 245 | No | Mark |

`768 + D ≤ 778` requires `D ≤ 10`, too short to tell images apart. **Does not fit** for any useful descriptor:

| Descriptor `D` | Payload | Missing at `t = 25` (`k = 778`) | Missing at `t = 20` (`k = 828`) |
| ---: | ---: | ---: | ---: |
| 64 | 832 | 54 | 4 |
| 128 | 896 | 118 | 68 |
| 256 | 1024 | 246 | 196 |

64 bits matches the size of the MVP's global dHash. The descriptor sizes worth evaluating are measured in [#63](https://github.com/KyraLabs/ogproof/issues/63).

### Regions

Fits with the example region layout below for every size in the table: 1552 bits available against a payload of at most 1024.

## Variant B: reconstruction with helper data

The fingerprint is binarized into `w`, `n` bits. A syndrome construction over an inner BCH code of length `n` and dimension `k_in` produces `n − k_in` bits of helper data `p`. The verifier binarizes the received fingerprint into `w'`, uses `p` to correct it back to `w`, and checks the signature.

Signed fields: `w` (recomputed by the verifier), then `p` (carried). Signing `p` stops an attacker from swapping the helper data to steer the reconstruction.

### Single block

| Bits | Field | Origin | Size | Signed | Stored |
| --- | --- | --- | ---: | --- | --- |
| 0–767 | UOV signature `s ‖ salt` | Signer | 768 | No | Mark |
| 768–(767 + n − k_in) | Helper data `p` | Inner encoder | `n − k_in` | Yes | Mark |
| Rest of the payload | Padding | Zero | `778 − 768 − (n − k_in)` | No | Mark, checked |
| 778–1022 | Outer parity | BCH encoder | 245 | No | Mark |
| — | `w` | Reconstructed from the pixels and `p` | `n` | Yes | Not stored |

Helper data fits only if `n − k_in ≤ 10`. **Does not fit** for inner codes that correct a useful number of fingerprint bits:

| Inner code | Corrects | Helper `n − k_in` | Payload | Missing at `t = 25` | Missing at `t = 20` |
| --- | ---: | ---: | ---: | ---: | ---: |
| BCH(127, 64) | 10 of 127 bits | 63 | 831 | 53 | 3 |
| BCH(255, 131) | 18 of 255 bits | 124 | 892 | 114 | 64 |

A per-file seed would add to the helper data; this layout assumes the binarization seed is fixed in the profile. How much the helper data reveals about `w` is measured in [#64](https://github.com/KyraLabs/ogproof/issues/64).

### Regions

Fits with the example region layout below for both inner codes: 1552 bits available against a payload of at most 892.

## Region layout

An example to size the problem, not a measured design. The image is split into `R` regions, each carrying its own 1024-bit watermark message with the same outer code. The payload is split into `K` fragments and extended to `R` with an erasure code, so any `K` readable regions recover it.

Example: `R = 4` quadrants, `K = 2`, Reed-Solomon over GF(2^8) applied byte by byte across the four fragments.

| Bits | Field | Origin | Size | Signed | Stored |
| --- | --- | --- | ---: | --- | --- |
| 0–1 | Region index | Position of the region in the grid when signing | 2 | No | Mark |
| 2–777 | Fragment | A data fragment of the payload, or an erasure-code parity fragment computed from the data fragments | 776 | Only through the payload fields it carries | Mark |
| 778–1022 | Outer parity | BCH encoder, per region, `t = 25` | 245 | No | Mark |
| 1023 | Unused | Zero | 1 | No | Mark, ignored |

The region index is needed because cropping moves regions, so the position alone does not identify them. The fragment is 97 bytes, a whole number for the byte-wise erasure code. A data fragment carries a slice of the payload: the signature bits in it are not signed, the descriptor or helper bits in it are, as in the single-block tables. A parity fragment is not signed; a wrong parity fragment or region index yields a wrong reassembly, which fails the padding check or the signature.

Payload available: `K × 776 = 1552` bits. The payload is padded with zeros to a multiple of 776 before it is split; the padding is checked after reassembly.

| Variant | Payload | Fits in 1552 | Spare |
| --- | ---: | --- | ---: |
| C | 768 | Yes, repeated in every region instead of split | 8 per region |
| A, `D = 256` | 1024 | Yes | 528 |
| B, BCH(255, 131) | 892 | Yes | 660 |

No field ties fragments to one image: fragments mixed from two images fail the signature check. Assumptions this example does not settle, all measured in the region pilot ([#60](https://github.com/KyraLabs/ogproof/issues/60)):

- That each region still carries 1024 bits with the error rate of a whole image. Chunky Seal processes images at 256 × 256, and a quadrant has a quarter of the pixels.
- That regions can be located after resizing and cropping. Alignment costs computation and perhaps synchronization patterns, not payload bits, so it is outside this budget.
- That two of four quadrants survive the crops in the transformation matrix ([#40](https://github.com/KyraLabs/ogproof/issues/40)).

## Summary

| Variant | Payload | Single block, `t = 25` | Single block, `t = 20` | Four regions, two needed |
| --- | ---: | --- | --- | --- |
| C | 768 | Fits, 10 spare | Fits, 60 spare | Fits, repeated |
| A, `D = 64` | 832 | Missing 54 | Missing 4 | Fits |
| A, `D = 256` | 1024 | Missing 246 | Missing 196 | Fits |
| B, BCH(127, 64) | 831 | Missing 53 | Missing 3 | Fits |
| B, BCH(255, 131) | 892 | Missing 114 | Missing 64 | Fits |

Lowering `t` to 20 does not rescue variants A or B: the smallest descriptor still misses 4 bits and the smallest helper 3, while correcting only 20 errors where heavy crops are expected to produce about 36. In a single block, variant C is the only candidate; variants A and B depend on the region pilot.

## Recomputing the budget

`node scripts/bch-budget.ts` derives the outer parity from the cyclotomic cosets modulo 1023, prints the table above, the boundary cases and the largest `t` each variant allows in a single block. `scripts/bch-budget.test.ts` checks the result against known BCH codes and against the table in [uov-signature.md](uov-signature.md#bit-budget-in-the-watermark).

Boundary cases at `t = 25`:

| Case | Payload | Capacity | Result |
| --- | ---: | ---: | --- |
| Exact fit | 778 | 778 | Fits, no padding |
| One bit too long | 779 | 778 | Missing 1 |
| Signature through a codec that only accepts whole bytes | 768 | 776 | Fits, 8 spare instead of 10 |
| Signature and a 32-bit helper | 800 | 778 | Missing 22 |

Capacity each variant needs from a single block:

| Variant | Payload | Largest `t` that fits | Fits at `t = 25` |
| --- | ---: | ---: | --- |
| C | 768 | 26 | Yes |
| A, `D = 64` | 832 | 19 | No |
| A, `D = 128` | 896 | 12 | No |
| A, `D = 256` | 1024 | None | No |
| B, BCH(127, 64) | 831 | 19 | No |
| B, BCH(255, 131) | 892 | 13 | No |
| 32-bit helper only | 800 | 22 | No |

Only variant C works with the channel protection the budget assumes. Every variant A or B layout needs a different capacity: either `t` at 19 or below, at best one error above the 18 expected on average after cropping and far from the 36 of heavy crops, or more raw bits than one block, which is the region pilot ([#60](https://github.com/KyraLabs/ogproof/issues/60)). A 256-bit descriptor does not fit in a single block at any `t`.
