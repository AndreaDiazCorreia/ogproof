import { buildStandaloneDemo } from "./standalone-demo.ts";

// The website itself (index.html and main.tsx) as one offline file, with publish and search off.
await buildStandaloneDemo("index", "h2-3-register.html", "ogproofApp", "main.tsx", { markOffline: true });
