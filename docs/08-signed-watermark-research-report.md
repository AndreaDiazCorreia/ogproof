# Signatures as watermarks: research report

As of 2026-12-17 · Andrea

Companion files: [09-publicly-detectable-watermark-deep-dive.md](09-publicly-detectable-watermark-deep-dive.md) (deep dive on the concept and on making removal costly) and [10-signed-watermark-reading-list.md](10-signed-watermark-reading-list.md) (papers and articles to review).

## Short answer

Yes, a file can be signed by putting the signature inside the content itself (the pixels, the audio samples, the frames) instead of the metadata, and verified without any registry, using only the signer's public key. What does not exist, and there are good theoretical reasons to believe it cannot exist, is a mark that is **impossible** to remove: what is achievable is a mark that is expensive to remove without visibly damaging the file.

There is also no single technique for "any format". The mark has to live in what the format treats as "the content" (what a person perceives), and that differs between a photo, an audio clip, a text, or an executable. In formats where every bit matters (code, binaries, compressed archives) there is no perceptual room to hide anything, so there the mark is as fragile as metadata.

The idea that best fits the question has a name in the literature: **publicly-detectable watermark**. A robust summary of the content is signed and that signature is embedded as a watermark; the verifier extracts the signature, recomputes the summary and checks both. Google DeepMind and Berkeley formalized it in 2025 and concluded that it is possible in theory but that its building blocks still break under adversarial attacks today. That makes it a good research topic, not a solved product.

## Metadata, watermark and fingerprint: three different places

**Metadata** (EXIF, XMP, the C2PA manifest) sits next to the content, in a box inside the file. It is exact and can carry a lot of information, but any social network, screenshot or re-export erases it unintentionally.

A **watermark** modifies the content itself imperceptibly, for example by slightly changing certain frequencies of the image. It survives many transformations because it travels with what is seen or heard, but it has very little capacity: current systems reliably carry between 32 and about 256 bits.

A **fingerprint** (or perceptual hash, like the PDQ or dHash used by ogproof) modifies nothing: it is computed from the content. That is why it cannot be "removed", but it carries no information about the author either; on its own it is only useful for looking things up in a database.

The question asks to combine the last two: the fingerprint provides the link to the content, the watermark carries the signature over that fingerprint, and so verification does not need a database. This is exactly the shift from the ogproof MVP, where the manifest travelled separately and the server acted as an index.

## Why "unremovable" is not achievable in a strict sense

There are three results worth knowing before designing anything.

The first is theoretical. [Zhang, Edelman, Francati, Venturi, Ateniese and Barak](https://arxiv.org/abs/2311.04378v3) ("Watermarks in the Sand", ICML 2024) prove that if an attacker can (a) judge whether a file is still of good quality and (b) perturb it while keeping quality, then they can random-walk among "good" versions until the mark disappears. They need neither the scheme nor the key. They frame it for AI-generated content, but the argument applies to any mark in perceptual content: if another version exists that looks the same and has no mark, it can in principle be reached.

The second is empirical. [UnMarker](https://arxiv.org/html/2405.08363v2) (Kassis and Hengartner, IEEE S&P 2025) removes image watermarks without knowing the scheme, without data and without querying the detector. Against HiDDeN, detection drops to 0%, against Stable Signature to 4%, and the most resistant schemes (StegaStamp, Tree-Ring) stay at 40 to 43%. Regeneration attacks with diffusion models achieve similar results.

The third is industry candor: the [TrustMark FAQ](https://opensource.contentauthenticity.org/docs/tm-faq) (Adobe) states that, like every invisible watermark, it can be removed with image processing, and its repository includes the code to do so.

The practical consequence for the experiment is to change the question. Instead of "unremovable", what can be measured is: how much visible degradation (in PSNR, SSIM or a human study) an attacker has to cause to remove the mark, and whether they can **forge** it (put a valid signature on someone else's content). The second property can be guaranteed with cryptography; the first can only be made more expensive.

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

The practical reading is that the experiment makes full sense for images, video and audio, partial sense for documents (marking the rendered version) and almost none for plain text, code or binaries. "Any format" can be framed as a common layer (signature, fingerprint, verification) with a different embedding module per modality, just like the "same engine" idea ogproof already had.

## The bottleneck: fitting a signature into 100 bits

The central problem is not cryptographic but one of space. A robust mark today carries 70 to 256 bits, and standardized post-quantum signatures take thousands. The table compares signature sizes with watermark capacity.

| Signature scheme | Post-quantum | Signature (bits) | Public key | Fits in |
| --- | --- | --- | --- | --- |
| BLS12-381 | No | 384 | 96 bytes | Chunky Seal (1024) |
| Ed25519 | No | 512 | 32 bytes | Chunky Seal (1024) |
| [SQIsign-L1](https://datatracker.ietf.org/doc/html/draft-mott-cose-sqisign-03) | Yes, NIST round 3 candidate | 1,184 | 65 bytes | Almost; needs about 1,200 bits plus error correction |
| UOV (level 1) | Yes, NIST round 3 candidate | about 770 (approx.) | hundreds of KB (approx.) | Chunky Seal, but the key is huge |
| Falcon-512 / FN-DSA | Yes | about 5,300 (approx.) | 897 bytes | No current watermark |
| ML-DSA-44 (used by ogproof) | Yes, FIPS 204 standard | 19,360 | 1,312 bytes | No current watermark |

SQIsign and UOV are among the nine candidates that [NIST advanced to round 3](https://groups.google.com/a/list.nist.gov/g/pqc-forum/c/LXoTAe5AN78/m/QaDCmGIpCwAJ) of the additional signatures process on May 14, 2026, with about two years of evaluation ahead. SQIsign is the natural choice for this experiment because of its small signature and key, at the cost of signing 100 to 1000 times slower than ML-DSA (seconds or minutes in a browser). For signing a file once, that slowness does not matter.

There is a second, subtler problem. A signature verifies exact bytes, but the perceptual summary the verifier recomputes changes slightly after JPEG compression. If the raw fingerprint is signed, verification fails even though the image is the same. The two known ways out are: also embed the fingerprint and check similarity (what [Fairoze et al.](https://arxiv.org/html/2502.04901) propose, which consumes even more bits), or quantize the fingerprint with a "fuzzy extractor", which turns a noisy vector into a stable string at the cost of some helper bits. Designing that step is probably the most original part of the experiment.

A third way out is to split the signature across several regions (for example, 4 quadrants of 300 bits each). It multiplies capacity but makes the mark more fragile to cropping, because losing a quadrant loses a piece of the signature; an erasure code across regions mitigates that.

## Verifying without a registry: how it would work

The proposed flow stores nothing per file on any server. The file verifies itself with the signer's public key.

When signing:

1. Compute a perceptual fingerprint of the content (for example, a DINOv2 or SSCD vector for images) and stabilize it with a fuzzy extractor, which produces a fixed string `h` and a few helper bits.
2. Sign `h` together with a short key identifier (about 32 to 64 bits) using SQIsign or, as a baseline, BLS.
3. Embed the signature, the key identifier and the helper bits as a watermark, with a Video Seal-style model trained for more capacity and with error correction.

When verifying:

1. Extract the mark. If nothing appears, the result is "no mark", which is not the same as "fake".
2. Recompute the fingerprint of the received file and, using the helper bits, reconstruct `h`.
3. Verify the signature over `h` with the public key. If valid, the content is what that key signed (or a perceptually identical version).

One piece remains open: where the public key comes from. There is no need to register each file, but the key must be published once, the way a PGP or SSH key is published today. It can live on the author's website, in a DID, or on GitHub. That is the difference from the ogproof MVP: it goes from "one record per file" to "one public key per person".

If you also want to prove **when** something was signed, that does require anchoring something outside (OpenTimestamps, for example), because a mark inside the file cannot prove its own date.

## Attacks and defenses

A publicly verifiable scheme has a weakness of its own: anyone can use the verifier as an oracle, try transformations and keep the first one that erases the mark. That is why public verification protects well against forgery and less well against removal.

| Attack | Goal | Possible defense | Status |
| --- | --- | --- | --- |
| Removal (regeneration, UnMarker) | Make the file look "unmarked" | Mark in global frequencies, adversarial training, several redundant marks | Can only be made more expensive, not prevented |
| Mark copying | Put your signature on someone else's content | The signature is bound to the content fingerprint: it does not verify on other content | Solved by design |
| Fingerprint collision | Craft a different image with the same fingerprint | More robust fingerprint models; Fairoze et al. saw SSCD drop to AUC 0.057 under a PGD attack, and DINOv2 holds up better | Open, active research |
| Re-marking | Attacker adds their own mark on top and claims authorship | External timestamp anchor: the oldest signature wins | Requires something outside the file |
| Verification oracle | Iterate against the public verifier until the mark is gone | Unavoidable if the verifier is public; limits how far "unremovable" can go | Inherent |
| Key theft | Sign in the author's name | Hardware-backed keys, revocation published alongside the key | Standard PKI problem |

In practice, the strong property you can promise is: **if the mark is present and verifies, the content comes from that key**. The absence of a mark proves nothing.

## Proposed experiment

The research question I propose is: **can a publicly verifiable post-quantum signature be embedded in an image so that it survives normal redistribution and removing it requires visible degradation?** It is concrete, measurable and nobody has closed it: DeepSignature (April 2026) attempts it with classical signatures and Fairoze et al. left the robust part open.

Suggested phases, from lower to higher risk:

1. **Baseline without training a neural network.** BLS signature (384 bits) over a quantized fingerprint, carried in the Video Seal or TrustMark mark split across regions. This gives a complete pipeline and reference numbers.
2. **Capacity.** Retrain or fine-tune Video Seal toward 1,200 to 1,500 bits, following what Chunky Seal did, so SQIsign-L1 fits with error correction.
3. **Stable fingerprint.** Compare DINOv2 and SSCD with a fuzzy extractor; measure how often the fingerprint is reconstructed exactly after JPEG, resizing, cropping and screenshots.
4. **Attacks.** Run UnMarker and diffusion regeneration; measure the degradation (PSNR, SSIM, LPIPS) needed to erase the mark and the forgery rate.
5. **Another modality.** Repeat with audio (AudioSeal) or rendered PDFs, to test the "same engine, different embedder" idea.

Minimum metrics: correct verification rate after each transformation, false positive rate (target below 1 in a million), removal cost in quality, and signing and verification times.

Before writing code, three things are worth deciding: whether post-quantum is a requirement or BLS is acceptable to start, which modality to start with (images recommended, since that is where the most open models exist), and whether a GPU is available to retrain the watermark, since phase 2 needs one.

## Sources

- [Watermarks in the Sand: Impossibility of Strong Watermarking for Generative Models](https://arxiv.org/abs/2311.04378v3), Zhang et al., 2023-2024
- [On the Difficulty of Constructing a Robust and Publicly-Detectable Watermark](https://arxiv.org/html/2502.04901), Fairoze et al. (Berkeley, Google DeepMind), February 2025
- [UnMarker: A Universal Attack on Defensive Image Watermarking](https://arxiv.org/html/2405.08363v2), Kassis and Hengartner, IEEE S&P 2025
- [DeepSignature: Digitally Signed, Content-Encoding Watermarks](https://pith.science/paper/2604.23016), Graf et al., April 2026 (abstract only)
- [TrustMark FAQ](https://opensource.contentauthenticity.org/docs/tm-faq), Adobe / Content Authenticity Initiative
- [Video Seal: Open and Efficient Video Watermarking](https://huggingface.co/papers/2412.09492.md), Meta FAIR, December 2024
- [We Can Hide More Bits (Chunky Seal)](https://ai.meta.com/research/publications/we-can-hide-more-bits-the-unused-watermarking-capacity-in-theory-and-practice/), Petrov et al., Meta, December 2025
- [AudioSeal: Proactive Detection of Voice Cloning with Localized Watermarking](https://arxiv.org/abs/2401.17264v2), Meta, 2024
- [Innamark: A Whitespace Replacement Information-Hiding Method](https://export.arxiv.org/pdf/2502.12710), Hellmeier et al., 2025
- [An early look at cryptographic watermarks for AI-generated content](https://blog.cloudflare.com/an-early-look-at-cryptographic-watermarks-for-ai-generated-content/), Cloudflare, March 2025
- [COSE SQIsign Internet-Draft](https://datatracker.ietf.org/doc/html/draft-mott-cose-sqisign-03), SQIsign sizes, April 2026
- [NIST announcement of round 3 of additional signatures](https://groups.google.com/a/list.nist.gov/g/pqc-forum/c/LXoTAe5AN78/m/QaDCmGIpCwAJ), May 14, 2026
- [On the (Im)possibility of Obfuscating Programs](https://www.boazbarak.org/Papers/obfuscate.pdf), Barak et al.

The UOV and Falcon sizes in the signature table are approximate, from memory, and should be confirmed against the specifications.
