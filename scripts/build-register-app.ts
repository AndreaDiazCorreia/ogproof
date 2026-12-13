import { buildStandaloneDemo } from "./standalone-demo.ts";

// The website itself (index.html and main.ts) as one offline file.
await buildStandaloneDemo("index", "h2-3-register.html", "ogproofApp", "main");
