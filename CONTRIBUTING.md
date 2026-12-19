# Contributing to ogproof

ogproof is a TypeScript project on Node 24 or later: a Vite website with Register and Verify screens, and an untrusted index server. The [hackathon proposal](docs/hackathon-old/proposal.md) is the reference design; [README.md](README.md) describes the product as built and records deviations from the design.

## Setup

```sh
npm install
npm run dev:server   # index server on port 3000
npm run dev          # website at http://localhost:5173, proxies /api to port 3000
```

Node runs the TypeScript sources directly; there is no build step for the server. `.npmrc` disables dependency install scripts and saves exact versions.

## Workflow

1. Branch from an up-to-date `main`. Name the branch `<type>/<short-description>`, prefixed with the task id when one exists, for example `feat/h1-4-fingerprint` or `fix/search-limit`.
2. Keep pull requests small and focused on one change.
3. Run `npm run typecheck` and `npm test` before every push. CI runs both, plus `npm run test:browser` and `npm run build`, on every pull request.
4. Merge once CI passes. Trivial fixes (typos, documentation, configuration) can go straight to `main`.

Every push to `main` deploys the public instance once CI passes, so `main` must stay releasable.

### Commits

[Conventional Commits](https://www.conventionalcommits.org), in English. The scope is the module or folder the change touches (`contract`, `engine`, `image`, `registry`, `server`, `web`, `cli`, `scripts`), left out when the change spans several. The subject is imperative, lower case and without a trailing period.

```
feat(engine): add color descriptors on the regional grid
fix(server): reject search requests without a profile
refactor(registry): split OpenTimestamps into format, calendar and verify modules
test(web): cover manifest import with a tampered root
docs: record where the demo profile stands
```

Types in use: `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `style`, `chore`, `ci`.

Pull requests are merged with a merge commit, so every commit in the branch reaches `main` as it was written and each one has to follow this format on its own. Keep them focused: one logical change per commit, because they are what a later `git bisect` walks. Tidy the commits before pushing; once pushed, add a new commit instead of rewriting them. Explain why in the body when the diff does not make it obvious.

- Never force-push `main` or rewrite shared history.
- Never commit secrets, private keys, `.env` files, `node_modules/`, `dist/` or SQLite databases.

### Pull requests

A pull request description states what changed, why, and how it was tested. Implementation pull requests include a minimal runnable demo whenever practical, preferably one downloadable HTML file:

- The demo runs the real code and shows only real outputs: no fake or preloaded results.
- The pull request and `README.md` state how to launch the demo and what to try.
- When a demo is not meaningful, such as a type-only change or an internal refactor, the pull request says why. Documentation-only changes need none.

## Project structure

```
src/
  contract/   types for the six shared operations
  engine/     normalization, fingerprints, comparison
  image/      shared HEIC decoder and color conversion for web and CLI
  registry/   canonical bytes, Merkle tree, keys, manifest, OpenTimestamps
  server/     index API over node:http and node:sqlite, static website
  web/        Register and Verify screens, in React
  cli/        evaluation runner
scripts/      build helpers, Chromium checks, tamper report and OpenTimestamps CLI
tests/        shared fixtures, integration tests and browser tests
demos/        generated standalone demos and the demo photo set
docs/         module documentation, hackathon-old/ design record and research/
```

Dependency rules:

1. `contract` imports nothing. Changes to it affect every module and need agreement from the maintainers of both `engine` and `registry`.
2. `engine` and `registry` import only `contract`, never each other. `engine` is pure and deterministic.
3. `server` imports `contract` and `registry`, never `engine`. It is an untrusted index: it returns candidates by distance and never decides whether something matches.
4. `image` uses the engine raster limits and types. Only `web` and `cli` combine the device adapters with the application modules.

Import modules through the `package.json` aliases (`#contract`, `#engine`, `#registry`). Work only inside the module the change belongs to.

## Coding style

- TypeScript in strict mode with ES modules.
- Only erasable syntax (`erasableSyntaxOnly`): no `enum`, no `namespace`, no parameter properties. Use string literal unions and `as const` objects.
- Relative imports include the `.ts` or `.tsx` extension. Type-only imports use `import type`.
- The website is React function components in `src/web/components/` (`.tsx`), one per file, with hooks in `src/web/hooks/`. The rest of `src/web/` is grouped by responsibility: `flows/` (screen logic), `views/` (wording and display rules), `index/` (index client, search, bundles, block headers), `device/` (image decoding, key and pending storage, input bindings), `config/` and `demos/` (standalone demo pages). Logic and wording stay in plain `.ts` modules without the DOM, such as the flows and the `*-view.ts` files, so `node:test` covers them; components only render what those modules return.
- `camelCase` for functions and variables, `PascalCase` for types, `SCREAMING_SNAKE_CASE` for constants.
- Handle errors explicitly. No silent fallbacks on invalid input, manifests or server responses.
- Minimal comments, only for intent the code cannot convey.
- Code, comments, documentation and commit messages in English. No emojis.

## Domain rules

These hold across every module and are checked in review:

- The photo never leaves the device. Only fingerprints and manifests are sent.
- The private key is generated and kept in the browser. It is never sent anywhere.
- The browser verifies everything the server returns: signature, Merkle root and timestamp.
- The registration ID is the hash of the canonical signed bytes. A retry reuses the built record: no new signature, no new date.
- The OpenTimestamps proof is stored outside the signed bytes.
- Visual result, manifest integrity and timestamp status are reported separately.
- Result wording follows the proposal: "No match found", never "not registered"; "Differences detected relative to the reference", never "altered"; never "authentic".
- Thresholds come from measurements with real photos, not from the design documents. Once the demo profile is frozen, changing it requires registering the references again.

## Testing

`npm test` runs module, script and integration tests. `npm run test:browser` requires a local `chromium` executable or `CHROMIUM` set to the Chrome or Chromium path. `node scripts/tamper-report.ts` prints the results of the same tamper cases as the registry tests. `node scripts/bch-budget.ts` recomputes the watermark bit budget of the research.

- Cross-module tests live in `tests/integration/`, Chromium tests in `tests/browser/` and shared fixtures in `tests/fixtures/`.
- Module tests live next to the code as `*.test.ts` and use `node:test` and `node:assert`.
- `registry` keeps its tamper tests: flipping one bit of a regional fingerprint, a color descriptor, the global fingerprint or a profile parameter must make verification fail.
- `engine` tests check determinism: the same image twice gives identical output.
- Tests never call public services such as OpenTimestamps calendars. Use injected fakes.

## Dependencies

Adding, removing or updating a dependency needs approval from the maintainers.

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

There is no OpenTimestamps dependency: the client lives in `src/registry/`.

## Photos

Demo photos are kept outside the repository, except the reference set in `demos/photos/`. Small test fixtures are allowed. Never commit a photo with embedded metadata: EXIF, GPS, XMP, C2PA or text chunks. Check PNG chunks and JPEG segments directly; ImageMagick does not report unknown PNG chunks such as C2PA's `caBX`.

## Documentation

- Keep `README.md`, `CONTRIBUTING.md` and `AGENTS.md` consistent when commands, structure or dependencies change.
- `docs/` root documents the code and stays in step with it. `docs/hackathon-old/` keeps the hackathon design as a record: do not rewrite it to match the code; record deviations in `README.md`. `docs/research/` holds the signed-watermark research.
- Documentation avoids second person, marketing language and exclamation marks.

## Security

Report vulnerabilities privately to the maintainers rather than in a public issue. Everything published to the public instance is readable by anyone, so test only with photos that can be public.
