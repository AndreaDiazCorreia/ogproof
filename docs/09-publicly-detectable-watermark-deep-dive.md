# Publicly-detectable watermarks, in depth

As of 2026-12-17 · Andrea

Part of the signed-watermark research. Main report: [08-signed-watermark-research-report.md](08-signed-watermark-research-report.md). Reading list: [10-signed-watermark-reading-list.md](10-signed-watermark-reading-list.md).

## How the construction works

The construction by [Fairoze, Ortiz-Jiménez, Vecerik, Jha and Gowal (2025)](https://arxiv.org/html/2502.04901) combines three pieces that already exist separately: a robust fingerprint, a digital signature and a "post-hoc" watermark (one added to an image that already exists). Their Theorem 5.1 proves the whole is unforgeable if the signature is secure and the fingerprint is hard to fool.

To sign an image `x` with the secret key `sk`:

1. Compute the fingerprint `e = E(x)`, a vector summarizing the visual content. `E` is a network such as SSCD or DINOv2, trained so that images that "look the same" produce nearby vectors.
2. Sign that fingerprint: `σ = Sign(sk, e)`.
3. Embed the pair `(σ, e)` as a watermark inside the pixels, producing `x'`, which looks the same as `x`.

To verify a received image `y` with the public key `pk`:

1. Decode the mark and obtain `(σ, e)`. If there is no mark, the result is "no mark".
2. Check that `σ` is a valid signature of `e` under `pk`. This proves the owner of `sk` signed that fingerprint.
3. Recompute `E(y)` and check that it is close to `e`. This proves the signed fingerprint belongs to **this** image and not another one.

The two checks need each other. Without step 3, someone could copy the mark from one of your photos and paste it onto another image: the signature would still be valid. Without step 2, anyone could make up a pair `(σ, e)`. Together they say "this key signed something that looks like this".

The authors also describe a non-robust warmup version that helps build intuition: the signature goes into the least significant bit of each pixel, and the signed value is a hash of the "rounded" image (each channel divided by 2), which does not change when those bits are touched. It is unforgeable and verifiable by anyone, but a JPEG destroys it. It is a good first prototype for the experiment because it isolates the cryptographic part from the vision part.

## Forging and removing are different problems

Making verification public separates two threats that traditional watermarks bundled together. **Forging** (making something look signed by you) is covered by cryptography: without `sk` there is no valid signature, and the fingerprint check prevents reusing someone else's signature. **Removing** (making something of yours look unmarked) is not covered by any key, and public verification makes it worse.

The reason is the so-called **sensitivity or oracle attack**, known since the late 1990s (Linnartz and van Dijk, Kalker). If the attacker has the detector, they can modify the image little by little, ask the detector whether the mark is still there, and move toward the decision boundary with minimal change. [Quiring, Arp and Rieck](https://arxiv.org/html/1703.05561) showed this is exactly the same problem as adversarial examples in machine learning. Classic defenses (randomized detectors, monitoring suspicious queries) do not work if the detector is open-source code running on the attacker's machine.

The design conclusion matters: in a public scheme, resistance to removal cannot come from secrecy, only from **geometry**, that is, from how far (in perceptual quality) the marked image sits from the boundary where the mark stops being readable.

[Saberi et al. (ICLR 2024)](https://proceedings.iclr.cc/paper_files/paper/2024/hash/744e09d3213ee53de88f04164a9b06ab-Abstract-Conference.html) formalize that geometry. **Low-perturbation** marks (minimal pixel changes) face an unavoidable trade-off between missing real marks and detecting fake ones, and "diffusion purification" erases them at almost no visual cost. **High-perturbation** marks resist diffusion but fall to an attack that trains a substitute model. They also show a spoofing attack: crafting "watermarked noise" and adding it to another image. In the signed scheme that attack fails because of the fingerprint check, which is a concrete advantage of signing over the fingerprint.

## What "costly to remove" means and how to measure it

The precise way to put it: the removal cost of a scheme is the minimum perceptual damage the best attacker must cause for the detector to stop seeing the mark. For a marked image `x'`, a set of attacks `A` and a perceptual distance `d`:

```latex
\mathrm{Cost}(x') = \min_{a \in A} \; d\big(x',\, a(x')\big) \quad \text{subject to} \quad \mathrm{Detect}\big(a(x')\big) = \text{no}
```

The ideal goal, which would be the contribution if achieved, is that removing the mark implies changing the content: the unmarked image is no longer "the same photo". At that point the question "can it be removed?" stops mattering, because what is left is a different image.

There are two ways to measure it, and both are worth using.

The **empirical** way is to run a battery of attacks and plot the detection rate against the remaining quality (PSNR, SSIM, LPIPS, or DreamSim, which is closer to human judgment). The [WAVES benchmark (ICML 2024)](https://proceedings.mlr.press/v235/an24a.html) does exactly this with three families of attacks: classic distortions, diffusion regeneration and adversarial attacks. The curve tells you where the "price" of your mark sits.

The **certified** way gives a mathematical guarantee: no perturbation smaller than a radius `r` can remove the mark. [Jiang et al. (ECCV 2024)](https://www.ecva.net/papers/eccv_2024/papers_ECCV/html/9971_ECCV_2024_paper.php) achieve this with randomized smoothing, a technique that adds noise many times and decides by vote. The limitation is that the radius is measured in pixel distance (ℓ2 norm), and regeneration attacks change pixels a lot without changing what is seen. That is why [Zhao et al. (NeurIPS 2024)](https://proceedings.neurips.cc/paper_files/paper/2024/hash/10272bfd0371ef960ec557ed6c866058-Abstract.html) prove that pixel-level marks are removable and recommend moving to **semantic** marks, tied to what the image shows. Certifying robustness in a perceptual distance rather than in pixels is an open question and a good research angle.

## The pieces that break today

Fairoze et al. conclude that the construction is possible in theory but its pieces are not ready. There are three, and each is a subproblem that can be tackled separately.

| Piece | What it must satisfy | What fails today | How to attack it |
| --- | --- | --- | --- |
| Fingerprint `E` | Images that look the same give nearby fingerprints, and it is very hard to craft a different image with a nearby fingerprint | With a 20-step PGD attack (4/255 change per pixel) the best SSCD fingerprint drops to AUC 0.057; DINOv2 holds up better. Earlier, [Apple's NeuralHash](https://arxiv.org/abs/2111.06628v5) was broken the same way | Adversarial training, combining several fingerprints, certified fingerprints |
| Watermark capacity | Carry signature plus fingerprint with error correction | The evaluated marks carry about 200 bits; signature and fingerprint together need considerably more | Higher-capacity models (Chunky Seal, 1024 bits), short signatures (SQIsign, BLS), not embedding the whole fingerprint |
| Stability | The signature verifies exact bytes, but the fingerprint shifts slightly after a JPEG | Solved by comparing by closeness, at the cost of embedding the full `e` | Fuzzy extractor: embed only "helper bits" that allow reconstructing the exact `e` |

The fingerprint row matters most for security, and it is worth understanding why. If an attacker can craft a collision, they can copy your mark onto another image and invisibly retouch it until its fingerprint approaches yours: they would have forged your signature without touching the cryptography. In other words, the unforgeability of the whole scheme depends on the adversarial robustness of a neural network, not only on the signature.

The fuzzy extractor comes from [Dodis, Reyzin and Smith](https://www.cs.bu.edu/~reyzin/fuzzy.html), who created it to derive stable keys from fingerprints (the biometric kind). It works on bit strings with Hamming distance, so the fingerprint vector must first be turned into bits (for example, with random hyperplanes: each bit says which side of a plane the vector falls on). The helper bits leak some information about the fingerprint, and measuring how much is part of the security analysis.

## Ideas to make removal more expensive

These are hypotheses to test, not published results. They are ordered from more to less established.

1. **Mark anchored to semantics.** Following Zhao et al., put the signal in high-level features (shapes, composition, low frequencies) rather than pixel noise. Diffusion regeneration, which keeps the content but redraws the detail, then tends to keep the mark too.
2. **Adversarial training of the decoder.** Train the mark against the removal attacks themselves (regeneration, UnMarker, PGD). Meta published [Pixel Seal](https://arxiv.org/pdf/2512.16874) in December 2025, which goes in this direction. The known risk is winning against seen attacks and losing against a new one.
3. **Two independent marks carrying the same signature.** One high-frequency and one semantic, each sufficient to verify. The measurable question is whether an attack that removes one also removes the other, or whether attacks must be combined and the visible damage adds up.
4. **Spatial repetition with an erasure code.** The signature spread over many regions with redundancy, so that, for example, 6 of 16 are enough to reconstruct it. Cropping or covering parts stops working; the whole image has to be attacked.
5. **Use the perceptual budget to the fullest.** Saberi et al. show that higher-perturbation marks resist diffusion better. A visibility model ("just noticeable difference" per area) allows more signal in textured areas and less in smooth skies, moving the image away from the boundary without it being noticed.
6. **Failure that leaves a trace.** The most speculative: design the mark so that removing it leaves detectable statistical traces, so the verifier can say "there was a mark here and it was attacked" instead of "no mark". I found no work that achieves this robustly, so it would be new territory.

None of these ideas breaks the theoretical limit of Zhang et al.: an attacker with good generative tools can always redraw the image. What they can achieve is making "redrawing" the only option, and that is already a defensible result.

## Open questions for the experiment

- Which perceptual distance is used as the "cost"? LPIPS and DreamSim are automatic, but the gold standard is a human study; it is worth deciding early because it defines every curve.
- Can robustness be certified in a perceptual distance instead of ℓ2? If so, it would be an original theoretical contribution.
- How much real entropy does the binarized fingerprint have? It determines how hard a brute-force collision is, and therefore the scheme's real security level, beyond the signature bits.
- What happens with re-marking? If an attacker puts their signature on top of yours, are both readable? Who wins without an external timestamp?
- Does the same architecture carry over to audio and video with the same numbers, or is the robust fingerprint the bottleneck in each modality?
