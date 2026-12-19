# UOV signature

As of 2026-12-19 · Andrea

Why UOV, with the uov-Is parameter set, is the signature carried by the signed watermark, and how it fits in the watermark's bit budget. Goals and decisions: [overview.md](overview.md). Watermark background: [signed-watermarks.md](signed-watermarks.md).

## Summary

- **Recommendation:** adopt uov-Is for the signed-watermark experiment, targeting NIST level 1. Its 96-byte (768-bit) signature is the only post-quantum one that fits inside a 1024-bit watermark ([alternatives](#alternatives)).
- **Why it fits:** a tiny signature and a huge public key (66 KB compressed). Each person publishes the key once, and fast verification allows trying thousands of candidate keys without a per-file registry.
- **Security:** basic UOV has stood for 27 years; recent attacks hit its variants (Rainbow, SNOVA, MAYO) harder than UOV itself. But uov-Is has no margin above the level 1 threshold and is not a standard yet ([history](#security-history)).
- **The limit is now the watermark:** the signature leaves 10 spare bits after error correction, which is not enough for the helper data a fuzzy extractor needs. The first experiment measures the real error rate after recompression and cropping ([bit budget](#bit-budget-in-the-watermark)).

## How UOV works

UOV signs by solving a system of quadratic equations that is hard for anyone but becomes linear for whoever holds the secret key. Kipnis, Patarin and Goubin proposed it in 1999 as a fix for Patarin's balanced "Oil and Vinegar" scheme (1997), which Kipnis and Shamir broke in 1998.

**The hard problem.** The public key is a list of m quadratic polynomials in n variables over a small finite field (GF(16) in uov-Is). Signing a message means finding a vector s such that P(s) = t, where t is the hash of the message. Solving random quadratic systems is NP-hard in general (the MQ problem), and no known quantum algorithm speeds it up beyond Grover.

**The trapdoor.** The n variables are split into v "vinegar" and m "oil" variables. The secret key is a subspace O of dimension m (the "oil space") on which all public polynomials vanish; put differently, the secret map never contains an oil-times-oil term. Fixing the vinegar variables at random leaves each equation linear in the oil variables, and solving an m×m linear system is trivial. Oil and vinegar do not mix, hence the name.

**Why "unbalanced".** With as many vinegar as oil variables (v = m), Kipnis and Shamir found the space O with linear algebra. With more vinegar than oil (in practice v ≈ 1.5 to 2 times m) that attack becomes exponential. uov-Is uses n = 160, m = 64, v = 96.

**Signing**, following the [round 3 specification](https://csrc.nist.gov/csrc/media/Projects/pqc-dig-sig/documents/UOV_Specification_R3.pdf):

1. Pick a random 128-bit salt and compute t = Hash(message ‖ salt).
2. Derive the vinegar variables pseudorandomly from the message, the salt, the secret seed and a counter.
3. Solve the linear system in the oil variables. If the matrix is singular (probability ≈ 1/16), increment the counter and retry.
4. The signature is the vector s (160 elements of 4 bits = 80 bytes) plus the salt (16 bytes): 96 bytes.

**Verifying** evaluates the m public polynomials at s and compares the result with Hash(message ‖ salt). Nothing is solved, so it is very fast, but the whole public key must be at hand.

The consequence that matters most for ogproof: the signature is small because it is one solution of the system, while the public key is huge because it is the entire system (64 polynomials with \~13,000 coefficients each).

## Parameters and sizes

Data from the [round 3 specification](https://csrc.nist.gov/csrc/media/Projects/pqc-dig-sig/documents/UOV_Specification_R3.pdf) and [liboqs](https://openquantumsafe.org/liboqs/algorithms/sig/uov). The relevant set is uov-Is: the smallest signature of all post-quantum candidates.

| Set | NIST level | Field | n / m / v | Signature (bytes) | Public key pkc (bytes) | Public key classic (bytes) |
| --- | --- | --- | --- | --- | --- | --- |
| uov-Is | 1 | GF(16) | 160 / 64 / 96 | 96 | 66,576 | 412,160 |
| uov-Ip | 1 | GF(256) | 119 / 45 / 74 | 135 | (see R3 spec) | 321,300 |
| uov-III | 3 | GF(256) | 193 / 72 / 121 | 209 | (see R3 spec) | 1,347,912 |
| uov-V | 5 | GF(256) | 259 / 96 / 163 | 275 | (see R3 spec) | 3,232,320 |

Each set has three interoperable variants that produce identical signatures:

- **classic** stores the expanded public key (faster to verify).
- **pkc** stores most of the public key as a seed and expands it during verification, which makes it 6 times smaller.
- **pkc+skc** also reduces the secret key to a 32-byte seed, at the cost of signing about 5 times slower.

**uov-Is speed** (median CPU cycles on Skylake, from the R3 spec): signing 120,526 (pkc) or 520,234 (pkc+skc); verifying 60,660 (classic) or 286,888 (pkc); key generation around 4 million. On a 3 GHz CPU, verifying one signature with pkc takes about 0.1 ms.

**Pitfall.** Round 3 changed the parameters of Ip, III and V to compensate for the wedge attack (see below), but not those of Is. Some libraries still ship round 2 parameters: [liboqs-js](https://open-quantum-safe.github.io/liboqs-js) lists uov-Ip with a 128-byte signature instead of 135. For uov-Is both rounds agree.

## Security history

Basic UOV has gone 27 years without being broken, and uov-Is still meets its target: according to the round 3 spec, its cheapest attack costs 2^143 operations (collision search), exactly the NIST level 1 threshold. Since 2020, attacks have been eating into the margin, and its more structured relatives (Rainbow, SNOVA, MAYO) took heavy hits.

| Date | Work | What it did | Effect on uov-Is |
| --- | --- | --- | --- |
| 2026 | [Merz and Ran, Schur–Macaulay matrices](https://eprint.iacr.org/2026/2181) | Algebraic attack on almost all round 2 parameters of UOV, MAYO, SNOVA and QR-UOV; several MAYO sets fell below their level and MAYO raised its parameters | None additional: the authors state that for UOV it does not improve on the wedge attack |
| 2026 | [Ikematsu and Furue](https://eprint.iacr.org/2026/1620) | Extends Ran's attack to cases where it failed; brings SNOVA level 1 down to 2^103 | No new results reported on UOV |
| 2026 | [Ding, Guo and Yang, memory effects](https://eprint.iacr.org/2026/1819) | Argues that treating memory as free overestimates the attacks; proposes alternative parameters in case NIST is not convinced | Defense: states that Is, Ip and III are secure enough |
| 2026 | [Single electromagnetic fault](https://eprint.iacr.org/2026/154) | One valid signature and one with an injected fault recover the secret key | Implementation attack; requires physical access to the signing device |
| 2025 | [Bauer, De Santis and Koleci, fault attacks](https://eprint.iacr.org/2025/2101) | Cheap clock glitching recovers MAYO and PROV keys (deterministic variants) | Same kind of physical risk |
| 2025 | [Ran, "Wedges, oil, and vinegar"](https://eprint.iacr.org/2025/1143) | Exterior algebra in characteristic 2; lowers Ip by 4 bits, III by 11, V by 20, MAYO2 by 28 | Wedge costs 2^158 for Is, not the limiting attack; this is why Ip, III and V changed in round 3 |
| 2022 | [Beullens, "Breaking Rainbow takes a weekend on a laptop"](https://eprint.iacr.org/2022/214.pdf) | Breaks Rainbow level 1 in \~53 hours on a laptop | The author states it does not apply to basic UOV |
| 2020 | [Beullens, intersection attack](https://eprint.iacr.org/2020/1343) | New attack on UOV and Rainbow that reduced the security of both | Already accounted for: intersection costs 2^176 for Is |
| 1999 | Kipnis, Patarin and Goubin | Propose UOV with v > m to escape the 1998 Kipnis–Shamir attack | Origin of the scheme |

**Reading the history.** The extra structure (layers in Rainbow, matrices in SNOVA, "whipping" in MAYO) is what breaks; plain UOV only loses a few bits of margin and is fixed by enlarging parameters. The spec's costs for uov-Is in the RAM model, in bits: collision 143, direct attack 162, Kipnis–Shamir 153, intersection 176, wedge 158. The spec warns that several of these estimates rely on heuristic conjectures with known counterexamples, so the exact figures may move.

**Physical attacks** matter less here: the signer is the author on their own device, and an attacker with physical access could already steal the key by other means. They do rule out signing on shared hardware or on a server someone could tamper with.

## Alternatives

The nine candidates of [NIST round 3](https://groups.google.com/a/list.nist.gov/g/pqc-forum/c/LXoTAe5AN78/m/hn_zYY32CgAJ) (announced May 14, 2026) are FAEST, HAWK, MAYO, MQOM, QR-UOV, SDitH, SNOVA, SQIsign and UOV. Only uov-Is fits the watermark budget; the next smallest, SNOVA, has a much worse attack history.

| Scheme (level 1) | Signature (bytes) | Public key (bytes) | Family | Note for ogproof |
| --- | --- | --- | --- | --- |
| [UOV](https://csrc.nist.gov/csrc/media/Projects/pqc-dig-sig/documents/UOV_Specification_R3.pdf) Is-pkc | 96 | 66,576 | Multivariate | Fits. The large key does not matter because it is published once per person |
| [SNOVA](https://blog.cloudflare.com/another-look-at-pq-signatures/) (37,17,2) | 106 | 9,842 | Multivariate (UOV with matrices) | Almost fits, but its parameters already fell to 2^103 ([Ikematsu and Furue](https://eprint.iacr.org/2026/1620)) |
| [UOV](https://openquantumsafe.org/liboqs/algorithms/sig/uov) Ip-pkc | 135 | \~43,000 | Multivariate | Does not fit in 1024 bits with error correction |
| [QR-UOV](https://blog.cloudflare.com/another-look-at-pq-signatures/) I | 157 | 23,657 | Multivariate | Does not fit |
| [MAYO](https://blog.cloudflare.com/another-look-at-pq-signatures/) two | 180 | 5,488 | Multivariate ("whipped" UOV) | Does not fit; parameters raised in 2026 after [Merz and Ran](https://eprint.iacr.org/2026/2181) |
| [SQIsign](https://sqisign.org/) v3.0 | 200 | 83 | Isogenies | Does not fit; tiny key, but signing costs \~94 million cycles |
| [HAWK](https://blog.cloudflare.com/another-look-at-pq-signatures/) 512 | 555 | 1,024 | Lattices | Does not fit |
| [FN-DSA](https://blog.cloudflare.com/another-look-at-pq-signatures/) 512 | 666 | 897 | Lattices (standard on the way) | Does not fit |
| [ML-DSA](https://blog.cloudflare.com/another-look-at-pq-signatures/) 44 | 2,420 | 1,312 | Lattices (FIPS 204) | Does not fit; remains the choice for the manifest |
| BLS12-381 (not post-quantum) | 48 | 96 | Classical | Fits; was the suggested baseline in the first plan |
| Ed25519 (not post-quantum) | 64 | 32 | Classical | Fits |

The sizes of SNOVA, QR-UOV, MAYO, HAWK and ML-DSA come from the [Cloudflare comparison](https://blog.cloudflare.com/another-look-at-pq-signatures/) (November 2024) and may have changed in round 3. UOV and SQIsign come from their current specifications. The two classical rows come from the first version of this research (384 and 512 bits).

Correction to the first version: it took SQIsign-L1 at 148 bytes (1,184 bits, 65-byte key) as the best option, and gave approximate UOV and Falcon sizes from memory. SQIsign v3.0 (September 1, 2026) signs with 200 bytes, so UOV became the only realistic candidate; the UOV and FN-DSA figures above replace the approximations. SHRINCS was also ruled out (see [overview.md](overview.md#decisions)).

## Bit budget in the watermark

The uov-Is signature fits in Chunky Seal, but only just: of 1024 raw bits, 778 remain usable after correcting 25 errors, and the signature takes 768. There is no room for anything else, not even a key identifier.

**Where the numbers come from.** [Chunky Seal](https://arxiv.org/html/2510.12812v2) (Petrov, Fernandez, Souček and Elsahar, Meta) embeds 1024 raw bits without an error-correcting code. Its bit accuracy is 99.74% clean, 98.79% after JPEG 50–80 and 98.25% ± 1.75 after 77–95% crops. A cropped image is therefore expected to have about 18 wrong bits out of 1024, and about 36 in a reasonable worst case. The signature does not tolerate a single wrong bit, so it is wrapped in an error-correcting code. The code is a binary primitive narrow-sense BCH code of length 1023; the remaining position stays outside the block. Each correctable error costs about 10 parity bits, and the exact figures are:

| Correctable errors `t` | Parity | Protected payload `k` | Left after 768 bits |
| ---: | ---: | ---: | ---: |
| 20 | 195 | 828 | 60 |
| 24 | 235 | 788 | 20 |
| 25 | 245 | 778 | 10 |
| 26 | 255 | 768 | 0 |
| 27 | 265 | 758 | −10 |

With `t = 25`:

| Item | Bits |
| --- | --- |
| Chunky Seal raw capacity | 1024 |
| BCH parity to correct 25 errors (2.4%) | 245 |
| Available payload | 778 |
| uov-Is signature (80 bytes of solution + 16 of salt) | 768 |
| Remaining | 10 |

Correcting 25 errors covers JPEG and typical crops, but not the worst case of heavy crops (\~36 errors). The first experiment measures the real error rate with the team's transformations (WhatsApp, screenshots, crops).

**What gets signed.** Not the file, which changes with every recompression, but a hash of the perceptual content stabilized with a fuzzy extractor: m = Hash(domain tag ‖ stable perceptual fingerprint). This also stops the copy attack: a mark pasted into another photo does not verify against the new image's fingerprint. The invisible mark (PSNR \~45 dB) changes the image very little, so the fuzzy extractor should absorb that change; this needs to be confirmed.

**Open problem: the helper data.** A code-offset fuzzy extractor ([Dodis et al., section 5](https://www.cs.bu.edu/~reyzin/papers/fuzzy.pdf)) produces public helper data for each file, and the verifier needs it to reconstruct the fingerprint. It has to travel with the file: kept by the signer, it would be a per-file registry again. Even a 32-bit helper exceeds the 10 spare bits. In a single block only a fixed public quantization with no per-file data fits, and it requires the fingerprint to come out bit-identical after marking and recompression. Carrying a signed descriptor or helper data needs more capacity, for example by splitting the message across image regions.

**Verifying without a registry.**

1. Extract the 1024 bits with the Chunky Seal detector.
2. Decode BCH and obtain the 96-byte signature, or fail: "no readable mark".
3. Compute the perceptual fingerprint of the image at hand.
4. Try the signature against known public keys (the claimed author's, or a directory). Each pkc verification costs \~0.1 ms, so 10,000 keys take one second.

**Why the large key is not a problem.** Each person publishes the key once (66 KB, less than a small photo) on their website, profile or a directory. That is the ideal case for UOV that [Cloudflare](https://blog.cloudflare.com/another-look-at-pq-signatures/) points out: the public key is known in advance and does not travel with each signature.

**The hidden cost is the watermark.** Chunky Seal has \~1.8 billion parameters (embedder 1,023M, extractor 774M) and was trained at 256×256 px. It needs a GPU and does not run in a browser. The UOV signature itself is cheap anywhere.

## Implementations

None is audited or recommended for production. The most direct route is liboqs (C, with bindings for Rust, Python and JS/WASM), which packages the official pqov code with round 3 parameters.

| Implementation | Language | UOV version | Use | Caveats |
| --- | --- | --- | --- | --- |
| [pqov](https://github.com/pqov/pqov) | C (ref, AVX2, NEON) | Official, from the UOV team | Canonical source, benchmarks | Public domain; the page does not list tagged versions |
| [liboqs](https://openquantumsafe.org/liboqs/algorithms/sig/uov) | C | Round 3 (pqov commit fac2ec1) | Serious prototypes, CLI, OpenSSL via oqs-provider | Tier 3 support, "best effort" maintenance; NEON does not pass the constant-time checks |
| [liboqs-rust](https://github.com/rosenpass/liboqs-rust) | Rust | The liboqs one | Research pipeline in Rust | Wrapper; inherits the state of liboqs |
| [liboqs-js](https://open-quantum-safe.github.io/liboqs-js) | JS + WASM | Mixed: Is matches, Ip/III/V show round 2 sizes | Browser or Node demo | Explicitly "research and prototyping"; destroy() must be called and keys are not wiped automatically |
| [uov-py](https://github.com/mjosaarinen/uov-py) | Python | Round 1 (Is did not change) | Understanding the algorithm by reading \~one file; passes the test vectors | Unoptimized, educational only |

Recommendation: uov-py to study the algorithm, and liboqs (from Python or Rust) for the real pipeline alongside Chunky Seal, which runs on PyTorch.

## Risks and open questions

The main risk is not that UOV breaks tomorrow, but that the margin is zero: if a future attack forces larger parameters, the signature grows and no longer fits in the watermark.

- **Zero cryptographic margin.** uov-Is sits exactly at 2^143, the level 1 minimum. If NIST asks for more, the next reasonable size (Ip, 135 bytes) does not fit. The format should carry an algorithm version byte (if it fits) or make the version implicit in the hash domain.
- **Not a standard yet.** Round 3 lasts about two years from May 2026, so a standard would not arrive before 2028. Fine for research; a product would need a migration plan.
- **Zero channel margin.** 10 free bits after error correction, with no room for fuzzy-extractor helper data; heavy crops will likely break decoding. Open: can capacity be raised by combining several regions of the image, or by using soft decoding instead of BCH?
- **Can the salt be shortened?** 16 of the 96 bytes are the random salt, which supports the security proof (signing the same message twice must not leak information). Shortening it is not backed by the spec; it would be a research topic in itself and is not advisable without a cryptographer.
- **Physical attacks.** A single injected fault recovers the key ([2026/154](https://eprint.iacr.org/2026/154)). Sign only on the author's own device.
- **The real bottleneck is the watermark.** Chunky Seal needs a GPU, is not designed to resist an attacker who knows the model, and crops are its weakest point.
- **Level 1 as the target** (equivalent to AES-128) is what allows everything to fit; it is an open question in [overview.md](overview.md#open-questions).

## Sources

From the most accessible to the most technical. All were opened for this document, except the original 1999 paper cited in the history.

1. [Cloudflare, "A look at the latest post-quantum signature standardization candidates"](https://blog.cloudflare.com/another-look-at-pq-signatures/) (November 2024). All candidates with a size table, and when UOV is a good fit.
2. [Wikipedia, Unbalanced oil and vinegar scheme](https://en.wikipedia.org/wiki/Unbalanced_oil_and_vinegar_scheme). Short intuition for the linear trapdoor. The 1997–1999 dates come from the original Kipnis, Patarin and Goubin paper (Eurocrypt 1999), not opened for this version.
3. [Saarinen's uov-py](https://github.com/mjosaarinen/uov-py). The whole algorithm in one readable Python file.
4. [UOV round 3 specification](https://csrc.nist.gov/csrc/media/Projects/pqc-dig-sig/documents/UOV_Specification_R3.pdf). Algorithms, parameters, attack cost table and performance. The main source.
5. [NIST round 3 announcement](https://groups.google.com/a/list.nist.gov/g/pqc-forum/c/LXoTAe5AN78/m/hn_zYY32CgAJ) (May 14, 2026) and [NIST IR 8610](https://csrc.nist.gov/pubs/ir/8610/final), the round 2 status report.
6. [Beullens 2022, "Breaking Rainbow takes a weekend on a laptop"](https://eprint.iacr.org/2022/214.pdf). Why Rainbow fell and UOV did not.
7. [Beullens 2020, intersection attack](https://eprint.iacr.org/2020/1343).
8. [Ran 2025, "Wedges, oil, and vinegar"](https://eprint.iacr.org/2025/1143). The attack that forced the round 3 changes.
9. [Ding, Guo and Yang 2026, memory effects](https://eprint.iacr.org/2026/1819). The UOV team's defense.
10. [Ikematsu and Furue 2026](https://eprint.iacr.org/2026/1620) and [cronokirby's summary](https://cronokirby.com/refs/2026-08-extending-the-applicability-of-algebraic-key-recovery-attacks-on-the-uov-signature-scheme.html). Extension of Ran's attack; the hit on SNOVA.
11. [Merz and Ran 2026, Schur–Macaulay matrices](https://eprint.iacr.org/2026/2181). The most recent attack on the whole family.
12. [Bauer, De Santis and Koleci 2025, fault attacks](https://eprint.iacr.org/2025/2101) and [single electromagnetic fault 2026](https://eprint.iacr.org/2026/154). Implementation risks.
13. [liboqs UOV page](https://openquantumsafe.org/liboqs/algorithms/sig/uov), [pqov](https://github.com/pqov/pqov), [liboqs-js](https://open-quantum-safe.github.io/liboqs-js), [liboqs-rust](https://github.com/rosenpass/liboqs-rust). For building.
14. [SQIsign](https://sqisign.org/). Current sizes of the isogeny-based alternative (v3.0).
15. [Petrov et al., "We Can Hide More Bits" (Chunky Seal)](https://arxiv.org/html/2510.12812v2). Capacity and robustness of the watermark that carries the signature.
