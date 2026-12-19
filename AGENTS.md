# ogproof - Repository Guidelines

ogproof registers a compact fingerprint of a photo and, when a copy circulates, shows which areas of the copy differ from the registered reference. Built in one day for the SHIP BA hackathon (December 13, 2026). Speed matters more than polish, but the demo must run on real results: no preloaded boxes, no simulated states.

The product is web only: a website with Register and Verify screens, plus an index server. `docs/hackathon-old/proposal.md` is the reference design; when documents disagree, it prevails, except that the mobile app it describes is replaced by the website.

## Project Structure

```
src/
  contract/   types for the six operations
  engine/     normalization, fingerprints, comparison
  image/      shared HEIC decoder and color conversion for web and CLI
  registry/   canonical bytes, Merkle tree, keys, manifest, OpenTimestamps
  server/     index API over node:http and node:sqlite
  web/        Vite and React website: Register and Verify screens
  cli/        evaluation runner used by the evaluation role
scripts/      build helpers, Chromium checks, tamper report and OpenTimestamps CLI
tests/        shared fixtures, integration tests and browser tests
demos/        generated standalone demos, committed
docs/         module documentation, hackathon-old/ design record and research/
```

## Module Responsibilities

- `contract/` - Inputs and outputs of the six operations: compute fingerprints, create record, register, search, verify manifest, compare. Imports nothing. Changes require agreement from both coders.
- `engine/` - Image normalization to 512 x 512, global dHash, regional descriptors (structure and color) on a configurable 4x4, 8x8 or 16x16 grid (baseline 8x8), comparison. Pure and deterministic. Coder 1.
- `image/` - Shared local HEIC decoding and color conversion. Uses engine raster limits and types.
- `registry/` - Canonical serialization, Merkle tree with leaf and node domain prefixes, ML-DSA-44 keys and signatures, manifest creation and verification, OpenTimestamps client. Coder 2.
- `server/` - Register and search endpoints. An untrusted index: it returns candidates by distance and never decides whether something matches. Coder 2.
- `web/` - UI only. Register screen (coder 1), Verify, record detail and manifest import (coder 2).
- `cli/` - Runs the engine over a folder of originals and variants and writes JSON or CSV. Coder 1.

Dependency rules: `engine` and `registry` import only `contract`, never each other. `server` imports `contract` and `registry`: it validates manifests and stamps them with OpenTimestamps, but never imports `engine`. Only `web` and `cli` combine modules. Import modules through the `package.json` aliases (`#contract`, `#engine`, `#registry`).

## Commands

- `npm install` - Install dependencies. `.npmrc` disables install scripts and saves exact versions.
- `npm run dev` - Website on port 5173, proxies `/api` to port 3000.
- `npm run dev:server` - Index server on port 3000 with reload.
- `npm run build` - Build the website into `dist/`, then the standalone demos.
- `npm run build:demo` - Regenerate the standalone demos in `demos/`.
- `npm start` - Run the index server.
- `npm run eval` - Run the evaluation CLI.
- `npm test` - Run module, script and integration tests with `node:test`.
- `npm run test:browser` - Run UI and parity tests with local Chromium (`CHROMIUM` overrides the executable).
- `node scripts/tamper-report.ts` - Run the shared manifest tamper cases.
- `node scripts/bch-budget.ts` - Recompute the watermark bit budget for the research variants.
- `npm run typecheck` - Type-check the whole project.

Run `npm run typecheck` and `npm test` before every push.

## Coding Style

- TypeScript, strict mode, ES modules. Node 24 or later runs the sources directly without a build step.
- Only erasable syntax (`erasableSyntaxOnly`): no `enum`, no `namespace`, no parameter properties. Use string literal unions and `as const` objects.
- Relative imports include the `.ts` or `.tsx` extension. Type-only imports use `import type`.
- The website is React function components in `src/web/components/` (`.tsx`), one per file, with hooks in `src/web/hooks/`. The rest of `src/web/` is grouped by responsibility: `flows/` (screen logic), `views/` (wording and display rules), `index/` (index client, search, bundles, block headers), `device/` (image decoding, key and pending storage, input bindings), `config/` and `demos/` (standalone demo pages). Logic and wording stay in plain `.ts` modules without the DOM, such as the flows and the `*-view.ts` files, so `node:test` covers them; components only render what those modules return.
- `camelCase` for functions and variables, `PascalCase` for types, `SCREAMING_SNAKE_CASE` for constants.
- Handle errors explicitly. No silent fallbacks on invalid input, manifests or server responses.
- Code, comments, documentation and commit messages in English. No emojis.

## Domain Rules

- The photo never leaves the device. Only fingerprints and manifests are sent.
- The private key is generated and kept in the browser. It is never sent anywhere.
- The browser verifies everything the server returns: signature, Merkle root and timestamp.
- The record id is the hash of the canonical signed bytes. A retry reuses the built record: no new signature, no new date.
- The OpenTimestamps proof is stored outside the signed bytes.
- Visual result, manifest integrity and timestamp status are reported separately.
- Result wording follows the proposal: "No match found", never "not registered"; "Differences detected relative to the reference", never "altered"; never "authentic".
- Thresholds come from measurements with the team's photos, not from the documents. Once the demo profile is frozen, changing it requires registering the references again.

## Testing

- Cross-module tests live in `tests/integration/`, Chromium tests in `tests/browser/` and shared fixtures in `tests/fixtures/`.
- Module tests live next to the code as `*.test.ts`, using `node:test` and `node:assert`.
- `registry` must keep the tamper tests: flipping one bit of a regional fingerprint, a color descriptor, the global fingerprint or a profile parameter must make verification fail.
- `engine` tests check determinism: the same image twice gives identical output.
- Tests do not call public services such as OpenTimestamps calendars.

## Demos

- Implementation pull requests include a minimal runnable demo whenever practical, so the author and reviewers can try the change. Prefer one downloadable HTML file.
- Demos run the real code and show only real outputs: no fake or preloaded results.
- State how to launch the demo and what to try, in the pull request and in `README.md`.
- If a demo is not meaningful (for example a type-only change or an internal refactor), say why in the pull request. Documentation-only changes need none.

## Dependencies

Do not add, remove or update dependencies without approval from the team.

| Purpose | Package |
| --- | --- |
| ML-DSA-44 signatures | `@noble/post-quantum` |
| SHA-256 and other hashes | `@noble/hashes` |
| EXIF orientation and ICC metadata | `exifr` |
| Local HEIC decoding in the browser and CLI | `libheif-js` |
| JPEG and PNG decoding in the CLI (dev) | `jpeg-js`, `pngjs` |
| Website bundler and dev server (dev) | `vite` |
| Website user interface, bundled into the site (dev) | `react`, `react-dom`, `@types/react`, `@types/react-dom` |
| Type checking (dev) | `typescript`, `@types/node` |

There is no OpenTimestamps dependency: the npm package is unmaintained and the TypeScript client is not published. The client lives in `registry/` and goes through the server if the calendars reject browser requests (CORS).

## Git

Hackathon rules, lighter than usual:

- Commit often. Conventional Commits with the module as scope, as described in `CONTRIBUTING.md`. One logical change per commit: pull requests are merged with a merge commit, so every commit reaches `main` as written.
- One branch per Todoist task, named after its id, for example `feat/h1-4-fingerprint`. Small pull requests into `main`; self-merge is fine once `npm run typecheck` and `npm test` pass.
- Trivial fixes (typos, docs, config) can go straight to `main`.
- Never force-push `main` or rewrite shared history.
- Never commit secrets, private keys, `.env` files, `node_modules/`, `dist/` or SQLite databases. Demo photos live in the shared folder, not in the repository, except the reference set in `demos/photos/`, committed with all metadata stripped; small test fixtures are allowed. Never commit a photo with embedded metadata: EXIF, GPS, XMP, C2PA or text chunks. Check PNG chunks and JPEG segments directly; ImageMagick does not report unknown PNG chunks such as C2PA's `caBX`.

## Documentation

- Keep `README.md`, `CONTRIBUTING.md` and this file consistent when commands, structure or dependencies change.
- `docs/` root documents the code and stays in step with it. `docs/hackathon-old/` is a condensed record of the hackathon design: do not rewrite it to match the code; record deviations in `README.md` instead. `docs/research/` holds the signed-watermark research.
