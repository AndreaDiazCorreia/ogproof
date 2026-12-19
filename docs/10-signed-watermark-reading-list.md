# Reading list: signed watermarks

As of 2026-12-17 · Andrea

Part of the signed-watermark research. Main report: [08-signed-watermark-research-report.md](08-signed-watermark-research-report.md). Deep dive: [09-publicly-detectable-watermark-deep-dive.md](09-publicly-detectable-watermark-deep-dive.md).

Nineteen sources in the suggested reading order: first the ones that define the problem, then the building blocks, then the attacks, and context at the end. The first five are enough to understand the core of the experiment.

| # | Source | Authors, year, venue | What it contributes |
| --- | --- | --- | --- |
| 1 | [On the Difficulty of Constructing a Robust and Publicly-Detectable Watermark](https://arxiv.org/html/2502.04901) | Fairoze, Ortiz-Jiménez, Vecerik, Jha, Gowal; 2025; arXiv | The central paper: defines the publicly-detectable watermark, gives the construction and shows where it breaks |
| 2 | [Watermarks in the Sand](https://arxiv.org/abs/2311.04378v3) | Zhang, Edelman, Francati, Venturi, Ateniese, Barak; 2023-2024; ICML 2024 | The theoretical limit: why "unremovable" does not exist in a strong sense |
| 3 | [Robustness of AI-Image Detectors: Fundamental Limits and Practical Attacks](https://proceedings.iclr.cc/paper_files/paper/2024/hash/744e09d3213ee53de88f04164a9b06ab-Abstract-Conference.html) | Saberi et al.; 2024; ICLR | Trade-off between removal and spoofing; low vs high perturbation |
| 4 | [Invisible Image Watermarks Are Provably Removable Using Generative AI](https://proceedings.neurips.cc/paper_files/paper/2024/hash/10272bfd0371ef960ec557ed6c866058-Abstract.html) | Zhao et al.; 2024; NeurIPS | Regeneration attack; the case for semantic watermarks |
| 5 | [Fraternal Twins: Unifying Attacks on Machine Learning and Digital Watermarking](https://arxiv.org/html/1703.05561) | Quiring, Arp, Rieck; 2018 | The oracle attack explained as adversarial examples; defenses |
| 6 | [Publicly-Detectable Watermarking for Language Models](https://eprint.iacr.org/2023/1661) | Fairoze, Garg, Jha, Mahloujifar, Mahmoody, Wang; 2024; IACR CIC | The same idea applied to generated text: signature embedded via rejection sampling |
| 7 | [Certifiably Robust Image Watermark](https://www.ecva.net/papers/eccv_2024/papers_ECCV/html/9971_ECCV_2024_paper.php) | Jiang, Guo, Hu, Jia, Gong; 2024; ECCV | Mathematical robustness guarantees with randomized smoothing |
| 8 | [Fuzzy Extractors](https://www.cs.bu.edu/~reyzin/fuzzy.html) | Dodis, Reyzin, Smith; 2004 (extended version 2008) | How to get a stable string from a noisy measurement; basis for stabilizing the fingerprint |
| 9 | [Learning to Break Deep Perceptual Hashing: The Use Case NeuralHash](https://arxiv.org/abs/2111.06628v5) | Struppek et al.; 2022; FAccT | Real-world case of a perceptual hash broken with adversarial collisions |
| 10 | [UnMarker: A Universal Attack on Defensive Image Watermarking](https://arxiv.org/html/2405.08363v2) | Kassis, Hengartner; 2025; IEEE S&P | The strongest removal attack without access to the scheme; public code |
| 11 | [WAVES: Benchmarking the Robustness of Image Watermarks](https://proceedings.mlr.press/v235/an24a.html) | An et al.; 2024; ICML | Standard attack battery and metrics; for measuring your removal cost |
| 12 | [Video Seal](https://huggingface.co/papers/2412.09492.md) | Meta FAIR; 2024 | Open 96-bit mark for image and video; good code starting point |
| 13 | [We Can Hide More Bits (Chunky Seal)](https://ai.meta.com/research/publications/we-can-hide-more-bits-the-unused-watermarking-capacity-in-theory-and-practice/) | Petrov, Fernandez, Souček, Elsahar; 2025; Meta | 1024-bit capacity; theoretical capacity limits |
| 14 | [Pixel Seal](https://arxiv.org/pdf/2512.16874) | Meta FAIR; 2025 | Adversarial training of the watermark (title seen only, not read) |
| 15 | [DeepSignature](https://pith.science/paper/2604.23016) | Graf et al.; April 2026 | The closest published work to this idea: signature inside the mark, public-key verification (abstract only) |
| 16 | [TrustMark FAQ](https://opensource.contentauthenticity.org/docs/tm-faq) | Adobe / Content Authenticity Initiative | How industry uses the watermark as a C2PA "soft binding" |
| 17 | [An early look at cryptographic watermarks](https://blog.cloudflare.com/an-early-look-at-cryptographic-watermarks-for-ai-generated-content/) | Cloudflare; March 2025 | Accessible explanation of pseudorandom codes (Christ and Gunn) and their limits |
| 18 | [Analysis of the Sensitivity Attack against Electronic Watermarks in Images](https://unpaywall.org/10.1007%2F3-540-49380-8_18) | Linnartz, van Dijk; 1998; Information Hiding | The original oracle attack (classic reference, not opened) |
| 19 | [COSE SQIsign Internet-Draft](https://datatracker.ietf.org/doc/html/draft-mott-cose-sqisign-03) | IETF; April 2026 | SQIsign sizes and speeds for choosing the signature |

Additional context for the post-quantum signature part: the [NIST round 3 announcement](https://groups.google.com/a/list.nist.gov/g/pqc-forum/c/LXoTAe5AN78/m/QaDCmGIpCwAJ) (May 14, 2026). For the limits on code and binaries: [On the (Im)possibility of Obfuscating Programs](https://www.boazbarak.org/Papers/obfuscate.pdf) by Barak et al.
