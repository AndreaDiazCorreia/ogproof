// Regenerates every standalone demo in demos/ from its page in src/web/.
import { buildStandaloneDemo } from "./standalone-demo.ts";

await buildStandaloneDemo("demos/normalization-demo", "h1-3-normalization.html", "ogproofNormalizationDemo");
await buildStandaloneDemo("demos/fingerprint-demo", "h1-4-fingerprints.html", "ogproofFingerprintDemo");
await buildStandaloneDemo("demos/comparison-demo", "h1-5-comparison.html", "ogproofComparisonDemo");
// The website itself as one offline file, with publish and search off.
await buildStandaloneDemo("index", "h2-3-register.html", "ogproofApp", "main.tsx", { markOffline: true });
