# Signed watermarks

As of 2026-12-19 · Andrea

How a signature can live inside the content of a file: where a mark can be placed, the publicly-detectable watermark construction, why forging and removing are different problems, and how to measure the cost of removal. Goals and decisions: [overview.md](overview.md). The signature and the bit budget: [uov-signature.md](uov-signature.md).

## Short answer

- A file can be signed by putting the signature inside its content (pixels, audio samples, frames) instead of its metadata, and verified without any registry, using only the signer's public key.
- A mark that is **impossible** to remove does not exist, and there are good theoretical reasons to believe it cannot. What is achievable is a mark that is expensive to remove without visibly damaging the file.
- No single technique covers "any format". The mark has to live in what the format treats as the content (what a person perceives). Where every bit matters (code, binaries, compressed archives) there is no room to hide anything, so the mark is as fragile as metadata.
- The idea has a name: **publicly-detectable watermark**. A robust summary of the content is signed and the signature is embedded as a watermark; the verifier extracts the signature, recomputes the summary and checks both. Google DeepMind and Berkeley formalized it in 2025: possible in theory, but its building blocks still break under adversarial attacks. A research topic, not a solved product.

## Metadata, watermark and fingerprint

| | Where it lives | Strength | Weakness |
| --- | --- | --- | --- |
| **Metadata** (EXIF, XMP, the C2PA manifest) | Next to the content, in a box inside the file | Exact; carries a lot of information | Any social network, screenshot or re-export erases it unintentionally |
| **Watermark** | Inside the content, changed imperceptibly (for example, certain frequencies of an image) | Travels with what is seen or heard, so it survives many transformations | Very little capacity: current systems reliably carry between 32 and about 256 bits |
| **Fingerprint** (perceptual hash, such as the PDQ or dHash used by ogproof) | Computed from the content; nothing is modified | Cannot be "removed" | Carries no information about the author; alone it only serves lookups in a database |

A signed watermark combines the last two: the fingerprint links to the content, the watermark carries the signature over that fingerprint, and verification needs no database. This is the shift from the ogproof MVP, where the manifest travelled separately and the server acted as an index.

## State of the art by file type

A mark is only robust where there is "perceptual slack": many versions of the file that a person cannot tell apart. Images, video and audio have plenty; text very little; code and binaries almost none.

| File type | Where the mark lives | Current reference | Capacity | What removes it |
| --- | --- | --- | --- | --- |
| Image | Imperceptible patterns learned by a neural network, mostly in global frequencies | [TrustMark](https://opensource.contentauthenticity.org/docs/tm-faq) (Adobe), Pixel Seal and Video Seal (Meta) | 100 raw bits, about 70 usable with error correction (TrustMark); 1024 bits in research ([Chunky Seal](https://ai.meta.com/research/publications/we-can-hide-more-bits-the-unused-watermarking-capacity-in-theory-and-practice/)) | UnMarker, diffusion regeneration, large crops |
| Video | Same per frame, with temporal consistency | [Video Seal](https://huggingface.co/papers/2412.09492.md) (Meta, open source) | 96 bits | Aggressive re-encoding combined with cropping; survives H.264 CRF 30 plus a 50% crop |
| Audio | Imperceptible perturbation of the signal, localized sample by sample | [AudioSeal](https://arxiv.org/abs/2401.17264v2) (Meta, ICML 2024) | 16-bit message plus detection | Voice re-synthesis, strong speed or pitch changes |
| Human-written text | Near-identical Unicode space characters, synonyms, punctuation | [Innamark](https://export.arxiv.org/pdf/2502.12710) (Fraunhofer, 2025) | About 0.04 bits per character | Retyping, Unicode normalization, paraphrasing |
| PDF and documents | In the text layer (as above) or in the rendered page (as an image) | No standard; marking the render is the most robust | Same as image, per page | Rewriting the text; the visual mark survives printing and screenshots |
| Code and executables | Compilation choices, instruction order, hidden structures | Software watermarking (Collberg line of work) | Variable | Any behavior-preserving transformation; [Barak et al.](https://www.boazbarak.org/Papers/obfuscate.pdf) show deep limits tied to obfuscation |
| Exact formats (ZIP, encrypted files, databases) | No perceptual space | Not applicable | 0 | Any bit change; only a classic detached signature works here |

The experiment makes full sense for images, video and audio, partial sense for documents (marking the rendered version) and almost none for plain text, code or binaries. "Any format" becomes an architecture: a common layer (signature, fingerprint, verification) and a different embedding module per modality, the same "same engine" idea ogproof already had.

## Publicly-detectable watermarks

### The construction

[Fairoze, Ortiz-Jiménez, Vecerik, Jha and Gowal (2025)](https://arxiv.org/html/2502.04901) combine three pieces that already exist separately: a robust fingerprint, a digital signature and a post-hoc watermark (one added to an image that already exists). Their Theorem 5.1 proves the whole is unforgeable if the signature is secure and the fingerprint is hard to fool.

Signing an image `x` with the secret key `sk`:

1. Compute the fingerprint `e = E(x)`, a vector summarizing the visual content. `E` is a network such as SSCD or DINOv2, trained so that images that look the same produce nearby vectors.
2. Sign the fingerprint: `σ = Sign(sk, e)`.
3. Embed the pair `(σ, e)` as a watermark in the pixels, producing `x'`, which looks the same as `x`.

Verifying a received image `y` with the public key `pk`:

1. Decode the mark and obtain `(σ, e)`. If there is no mark, the result is "no mark".
2. Check that `σ` is a valid signature of `e` under `pk`. This proves the owner of `sk` signed that fingerprint.
3. Recompute `E(y)` and check that it is close to `e`. This proves the signed fingerprint belongs to **this** image and not another one.

The two checks need each other. Without step 3, a mark copied from one photo onto another image would still carry a valid signature. Without step 2, anyone could make up a pair `(σ, e)`. Together they say "this key signed something that looks like this".

The ogproof design does not embed `e`: it signs a stable string reconstructed with a fuzzy extractor, so only the signature is embedded (see [overview.md](overview.md#current-design)).

### Warmup version

The authors also describe a non-robust version that builds intuition. The signature goes into the least significant bit of each pixel, and the signed value is a hash of the "rounded" image (each channel divided by 2), which does not change when those bits are touched. It is unforgeable and verifiable by anyone, but a JPEG destroys it. It is phase 1 of the experiment because it isolates the cryptographic part from the vision part.

### Fitting the signature

The bottleneck is space, not cryptography. A robust mark carries 70 to 256 bits today (the marks Fairoze et al. evaluated carry about 200), while standardized post-quantum signatures take thousands of bits. Chunky Seal raises capacity to 1024 bits, and uov-Is is the only post-quantum signature that fits; sizes and the bit budget are in [uov-signature.md](uov-signature.md#bit-budget-in-the-watermark).

Correction: the first version of this research took SQIsign-L1 at 1,184 bits (148 bytes) as the best option. SQIsign v3.0 (September 1, 2026) signs with 200 bytes, so UOV replaced it. The plan built on that version (a BLS baseline of 384 bits in Video Seal or TrustMark split across regions, then fine-tuning Video Seal toward 1,200 to 1,500 bits for SQIsign-L1, with a 32 to 64-bit key identifier embedded next to the signature) is superseded by the [current phases](overview.md#phases).

A second problem is stability. A signature verifies exact bytes, but the fingerprint shifts slightly after JPEG compression, so a signature over the raw fingerprint fails on the same image. Two ways out:

- **Embed the fingerprint too and compare by closeness**, as Fairoze et al. do. It consumes even more bits.
- **Quantize the fingerprint with a fuzzy extractor**, which turns a noisy vector into a stable string at the cost of some helper bits. Designing this step is probably the most original part of the experiment.

A third option is to split the signature across regions (for example, 4 quadrants of 300 bits each). It multiplies capacity but makes the mark more fragile to cropping, because losing a quadrant loses a piece of the signature; an erasure code across regions mitigates that.

### The pieces that break today

Fairoze et al. conclude that each piece is not ready yet. Each is a subproblem that can be tackled separately.

| Piece | What it must satisfy | What fails today | How to attack it |
| --- | --- | --- | --- |
| Fingerprint `E` | Images that look the same give nearby fingerprints, and crafting a different image with a nearby fingerprint is very hard | With a 20-step PGD attack (4/255 change per pixel) the best SSCD fingerprint drops to AUC 0.057; DINOv2 holds up better. [Apple's NeuralHash](https://arxiv.org/abs/2111.06628v5) was broken the same way | Adversarial training, combining several fingerprints, certified fingerprints |
| Watermark capacity | Carry signature plus fingerprint with error correction | The evaluated marks carry about 200 bits; signature and fingerprint together need considerably more | Higher-capacity models (Chunky Seal, 1024 bits), short signatures (SQIsign or BLS in the first analysis, now UOV), not embedding the whole fingerprint |
| Stability | The signature verifies exact bytes, but the fingerprint shifts after a JPEG | Solved by comparing by closeness, at the cost of embedding the full `e` | Fuzzy extractor: embed only helper bits that allow reconstructing the exact `e` |

The fingerprint matters most for security. An attacker who can craft a collision copies a mark onto another image and invisibly retouches it until its fingerprint approaches the original's: the signature is forged without touching the cryptography. The unforgeability of the whole scheme therefore depends on the adversarial robustness of a neural network, not only on the signature.

The fuzzy extractor comes from [Dodis, Reyzin and Smith](https://www.cs.bu.edu/~reyzin/fuzzy.html), who created it to derive stable keys from biometric fingerprints. It works on bit strings with Hamming distance, so the fingerprint vector must first be turned into bits (for example with random hyperplanes: each bit says which side of a plane the vector falls on). The helper bits leak some information about the fingerprint; measuring how much is part of the security analysis.

## Forging versus removing

Public verification separates two threats that traditional watermarks bundled together.

- **Forging** (making something look signed by a given author) is covered by cryptography: without `sk` there is no valid signature, and the fingerprint check prevents reusing someone else's signature.
- **Removing** (making marked content look unmarked) is not covered by any key, and public verification makes it worse.

### Why "unremovable" is not achievable

- **Theory.** [Watermarks in the Sand](https://arxiv.org/abs/2311.04378v3) (Zhang, Edelman, Francati, Venturi, Ateniese and Barak, ICML 2024) proves that an attacker who can (a) judge whether a file is still of good quality and (b) perturb it while keeping quality can random-walk among good versions until the mark disappears, with neither the scheme nor the key. It is framed for AI-generated content, but applies to any mark in perceptual content: if an unmarked version that looks the same exists, it can in principle be reached.
- **Practice.** [UnMarker](https://arxiv.org/html/2405.08363v2) (Kassis and Hengartner, IEEE S&P 2025) removes image watermarks without knowing the scheme, without data and without querying the detector. Detection drops to 0% against HiDDeN and 4% against Stable Signature; the most resistant schemes (StegaStamp, Tree-Ring) stay at 40 to 43%. Diffusion regeneration attacks achieve similar results.
- **Industry.** The [TrustMark FAQ](https://opensource.contentauthenticity.org/docs/tm-faq) (Adobe) states that, like every invisible watermark, it can be removed with image processing, and its repository includes the code to do so.

The measurable question is therefore not "can it be removed" but how much visible degradation an attacker must cause to remove it, and whether they can forge it. The second can be guaranteed with cryptography; the first can only be made more expensive.

### The oracle attack

The **sensitivity or oracle attack** is known since the late 1990s (Linnartz and van Dijk, Kalker). An attacker with the detector modifies the image little by little, asks whether the mark is still there, and moves toward the decision boundary with minimal change. [Quiring, Arp and Rieck](https://arxiv.org/html/1703.05561) showed this is the same problem as adversarial examples in machine learning. Classic defenses (randomized detectors, monitoring suspicious queries) do not work when the detector is open-source code on the attacker's machine.

Consequence for the design: in a public scheme, resistance to removal cannot come from secrecy, only from **geometry**, that is, how far in perceptual quality the marked image sits from the boundary where the mark stops being readable.

[Saberi et al. (ICLR 2024)](https://proceedings.iclr.cc/paper_files/paper/2024/hash/744e09d3213ee53de88f04164a9b06ab-Abstract-Conference.html) formalize that geometry:

- **Low-perturbation** marks (minimal pixel changes) face an unavoidable trade-off between missing real marks and detecting fake ones, and diffusion purification erases them at almost no visual cost.
- **High-perturbation** marks resist diffusion but fall to an attack that trains a substitute model.
- A **spoofing** attack crafts "watermarked noise" and adds it to another image. In the signed scheme it fails because of the fingerprint check, a concrete advantage of signing over the fingerprint.

## Removal cost

The removal cost of a scheme is the minimum perceptual damage the best attacker must cause for the detector to stop seeing the mark. For a marked image `x'`, a set of attacks `A` and a perceptual distance `d`:

```latex
\mathrm{Cost}(x') = \min_{a \in A} \; d\big(x',\, a(x')\big) \quad \text{subject to} \quad \mathrm{Detect}\big(a(x')\big) = \text{no}
```

The ideal goal, which would be the contribution if achieved, is that removing the mark implies changing the content: the unmarked image is no longer "the same photo", so whether the mark can be removed stops mattering.

### Measuring it

- **Empirical.** Run a battery of attacks and plot the detection rate against remaining quality (PSNR, SSIM, LPIPS, or DreamSim, which is closer to human judgment). The [WAVES benchmark (ICML 2024)](https://proceedings.mlr.press/v235/an24a.html) does this with three families of attacks: classic distortions, diffusion regeneration and adversarial attacks. The curve shows where the "price" of the mark sits.
- **Certified.** A mathematical guarantee that no perturbation smaller than a radius `r` removes the mark. [Jiang et al. (ECCV 2024)](https://www.ecva.net/papers/eccv_2024/papers_ECCV/html/9971_ECCV_2024_paper.php) achieve it with randomized smoothing (adding noise many times and deciding by vote). The radius is measured in pixel distance (ℓ2 norm), and regeneration attacks change pixels a lot without changing what is seen. That is why [Zhao et al. (NeurIPS 2024)](https://proceedings.neurips.cc/paper_files/paper/2024/hash/10272bfd0371ef960ec557ed6c866058-Abstract.html) prove that pixel-level marks are removable and recommend **semantic** marks, tied to what the image shows. Certifying robustness in a perceptual distance rather than in pixels is open and a good research angle.

Both are worth using.

### Ideas to make removal more expensive

Hypotheses to test, not published results, ordered from more to less established.

1. **Mark anchored to semantics.** Following Zhao et al., put the signal in high-level features (shapes, composition, low frequencies) rather than pixel noise. Diffusion regeneration, which keeps the content but redraws the detail, then tends to keep the mark too.
2. **Adversarial training of the decoder.** Train the mark against the removal attacks themselves (regeneration, UnMarker, PGD). Meta's [Pixel Seal](https://arxiv.org/pdf/2512.16874) (December 2025) goes in this direction. The known risk is winning against seen attacks and losing against a new one.
3. **Two independent marks carrying the same signature.** One high-frequency and one semantic, each sufficient to verify. The measurable question is whether an attack that removes one also removes the other, or whether attacks must be combined and the visible damage adds up.
4. **Spatial repetition with an erasure code.** The signature spread over many regions with redundancy, so that, for example, 6 of 16 suffice to reconstruct it. Cropping or covering parts stops working; the whole image has to be attacked.
5. **Use the perceptual budget to the fullest.** Saberi et al. show that higher-perturbation marks resist diffusion better. A visibility model ("just noticeable difference" per area) allows more signal in textured areas and less in smooth skies, moving the image away from the boundary unnoticed.
6. **Failure that leaves a trace.** The most speculative: removing the mark leaves detectable statistical traces, so the verifier can say "there was a mark here and it was attacked" instead of "no mark". No work found achieves this robustly; it would be new territory.

None of these breaks the limit of Zhang et al.: an attacker with good generative tools can always redraw the image. What they can achieve is making redrawing the only option, which is already a defensible result.

## Attacks and defenses

Anyone can use a public verifier as an oracle, so public verification protects well against forgery and less well against removal.

| Attack | Goal | Possible defense | Status |
| --- | --- | --- | --- |
| Removal (regeneration, UnMarker) | Make the file look unmarked | Mark in global frequencies, adversarial training, several redundant marks | Can only be made more expensive, not prevented |
| Mark copying | Put a signature on someone else's content | The signature is bound to the content fingerprint: it does not verify on other content | Solved by design |
| Fingerprint collision | Craft a different image with the same fingerprint | More robust fingerprint models; SSCD drops to AUC 0.057 under PGD, DINOv2 holds up better | Open, active research |
| Re-marking | Add one's own mark on top and claim authorship | External timestamp anchor: the oldest signature wins | Requires something outside the file |
| Verification oracle | Iterate against the public verifier until the mark is gone | Unavoidable if the verifier is public; limits how far "unremovable" can go | Inherent |
| Key theft | Sign in the author's name | Hardware-backed keys, revocation published alongside the key | Standard PKI problem |

The strong property that can be promised: **if the mark is present and verifies, the content comes from that key**. The absence of a mark proves nothing.

## Open questions

- Which perceptual distance is the "cost"? LPIPS and DreamSim are automatic, but the gold standard is a human study. Deciding early matters because it defines every curve.
- Can robustness be certified in a perceptual distance instead of ℓ2? It would be an original theoretical contribution.
- How much real entropy does the binarized fingerprint have? It sets how hard a brute-force collision is, and so the real security level beyond the signature bits.
- What happens with re-marking? If an attacker signs on top, are both marks readable, and who wins without an external timestamp?
- Does the architecture carry over to audio and video with the same numbers, or is the robust fingerprint the bottleneck in each modality?

## Sources

In suggested reading order: the problem, then building blocks, then attacks, then context. The first five are enough to understand the core of the experiment. UOV sources are in [uov-signature.md](uov-signature.md#sources).

Core:

1. [On the Difficulty of Constructing a Robust and Publicly-Detectable Watermark](https://arxiv.org/html/2502.04901). Fairoze, Ortiz-Jiménez, Vecerik, Jha, Gowal (Berkeley, Google DeepMind); February 2025; arXiv. The central paper: defines the publicly-detectable watermark, gives the construction and shows where it breaks.
2. [Watermarks in the Sand: Impossibility of Strong Watermarking for Generative Models](https://arxiv.org/abs/2311.04378v3). Zhang, Edelman, Francati, Venturi, Ateniese, Barak; 2023-2024; ICML 2024. The theoretical limit: why "unremovable" does not exist in a strong sense.
3. [Robustness of AI-Image Detectors: Fundamental Limits and Practical Attacks](https://proceedings.iclr.cc/paper_files/paper/2024/hash/744e09d3213ee53de88f04164a9b06ab-Abstract-Conference.html). Saberi et al.; 2024; ICLR. Trade-off between removal and spoofing; low versus high perturbation.
4. [Invisible Image Watermarks Are Provably Removable Using Generative AI](https://proceedings.neurips.cc/paper_files/paper/2024/hash/10272bfd0371ef960ec557ed6c866058-Abstract.html). Zhao et al.; 2024; NeurIPS. Regeneration attack; the case for semantic watermarks.
5. [Fraternal Twins: Unifying Attacks on Machine Learning and Digital Watermarking](https://arxiv.org/html/1703.05561). Quiring, Arp, Rieck; 2018. The oracle attack explained as adversarial examples; defenses.

Building blocks:

6. [Publicly-Detectable Watermarking for Language Models](https://eprint.iacr.org/2023/1661). Fairoze, Garg, Jha, Mahloujifar, Mahmoody, Wang; 2024; IACR CIC. The same idea for generated text: signature embedded via rejection sampling.
7. [Certifiably Robust Image Watermark](https://www.ecva.net/papers/eccv_2024/papers_ECCV/html/9971_ECCV_2024_paper.php). Jiang, Guo, Hu, Jia, Gong; 2024; ECCV. Robustness guarantees with randomized smoothing.
8. [Fuzzy Extractors](https://www.cs.bu.edu/~reyzin/fuzzy.html). Dodis, Reyzin, Smith; 2004 (extended version 2008). A stable string from a noisy measurement; basis for stabilizing the fingerprint.
9. [Video Seal: Open and Efficient Video Watermarking](https://huggingface.co/papers/2412.09492.md). Meta FAIR; December 2024. Open 96-bit mark for image and video; good code starting point.
10. We Can Hide More Bits (Chunky Seal): [Meta publication](https://ai.meta.com/research/publications/we-can-hide-more-bits-the-unused-watermarking-capacity-in-theory-and-practice/), [arXiv](https://arxiv.org/html/2510.12812v2). Petrov, Fernandez, Souček, Elsahar; December 2025; Meta. 1024-bit capacity and theoretical capacity limits.
11. [Pixel Seal](https://arxiv.org/pdf/2512.16874). Meta FAIR; 2025. Adversarial training of the watermark (title seen only, not read).
12. [AudioSeal: Proactive Detection of Voice Cloning with Localized Watermarking](https://arxiv.org/abs/2401.17264v2). Meta; 2024; ICML. Localized audio watermark with a 16-bit message.
13. [Innamark: A Whitespace Replacement Information-Hiding Method](https://export.arxiv.org/pdf/2502.12710). Hellmeier et al.; 2025. Watermark for human-written text through Unicode whitespace.

Attacks:

14. [Learning to Break Deep Perceptual Hashing: The Use Case NeuralHash](https://arxiv.org/abs/2111.06628v5). Struppek et al.; 2022; FAccT. A real perceptual hash broken with adversarial collisions.
15. [UnMarker: A Universal Attack on Defensive Image Watermarking](https://arxiv.org/html/2405.08363v2). Kassis, Hengartner; 2025; IEEE S&P. The strongest removal attack without access to the scheme; public code.
16. [WAVES: Benchmarking the Robustness of Image Watermarks](https://proceedings.mlr.press/v235/an24a.html). An et al.; 2024; ICML. Standard attack battery and metrics for measuring removal cost.
17. [Analysis of the Sensitivity Attack against Electronic Watermarks in Images](https://unpaywall.org/10.1007%2F3-540-49380-8_18). Linnartz, van Dijk; 1998; Information Hiding. The original oracle attack (classic reference, not opened).

Context:

18. [DeepSignature: Digitally Signed, Content-Encoding Watermarks](https://pith.science/paper/2604.23016). Graf et al.; April 2026. The closest published work: signature inside the mark, public-key verification (abstract only).
19. [TrustMark FAQ](https://opensource.contentauthenticity.org/docs/tm-faq). Adobe / Content Authenticity Initiative. How industry uses the watermark as a C2PA "soft binding"; admits it can be removed.
20. [An early look at cryptographic watermarks for AI-generated content](https://blog.cloudflare.com/an-early-look-at-cryptographic-watermarks-for-ai-generated-content/). Cloudflare; March 2025. Accessible explanation of pseudorandom codes (Christ and Gunn) and their limits.
21. [COSE SQIsign Internet-Draft](https://datatracker.ietf.org/doc/html/draft-mott-cose-sqisign-03). IETF; April 2026. SQIsign-L1 sizes used in the first comparison, superseded by SQIsign v3.0.
22. [NIST announcement of round 3 of additional signatures](https://groups.google.com/a/list.nist.gov/g/pqc-forum/c/LXoTAe5AN78/m/QaDCmGIpCwAJ). NIST; May 14, 2026. The nine candidates advanced, including UOV and SQIsign.
23. [On the (Im)possibility of Obfuscating Programs](https://www.boazbarak.org/Papers/obfuscate.pdf). Barak et al. Limits on watermarking code and binaries.
