# ogproof

ogproof registers a compact fingerprint of a photo and, when a copy of it circulates, shows which areas of the copy differ from the registered reference. The photo is processed on the device and never uploaded; the service stores only fingerprints and signed manifests.

Built for the SHIP BA hackathon, Buenos Aires, December 13, 2026.

## What it includes

- **Website** with two screens, running all computation in the browser:
  - **Register**: computes fingerprints, signs them and submits the manifest.
  - **Verify**: processes a suspicious copy, finds the reference and draws boxes over the areas that differ.
- **Index server**: stores manifests and returns candidates by fingerprint distance. It holds no authority; the browser verifies everything it returns.

## How it works

1. The image is normalized to 512 x 512 and split into an 8 x 8 grid.
2. A global 64-bit dHash is computed for search, plus a structure (dHash) and color descriptor per region.
3. The region descriptors form a SHA-256 Merkle tree. The root is signed with ML-DSA-44; the private key stays on the device.
4. The manifest (fingerprints, root, signature, public key) is sent to the index and anchored in Bitcoin with OpenTimestamps.
5. To verify, the copy is fingerprinted the same way, candidates are fetched by global fingerprint, their signature, Merkle root and timestamp are checked, and regions are compared one by one.

The manifest can be downloaded and verified without the index.

ogproof proves that an image matches a reference signed by a given key before a given date, and which areas differ from it. It does not prove the photo was unedited before registration, and a failed search does not prove a photo was never registered.

## Getting started

Requires Node.js 24 or later, which runs the TypeScript sources directly. `.npmrc` disables dependency install scripts.

```sh
npm install
npm run dev          # website at http://localhost:5173, proxies /api to port 3000
npm run dev:server   # index server on port 3000
```

| Script | Purpose |
| --- | --- |
| `npm run build` | Build the website into `dist/` |
| `npm start` | Run the index server |
| `npm run eval` | Run the evaluation CLI over a folder of photos |
| `npm test` | Run `src/**/*.test.ts` with `node:test` |
| `npm run typecheck` | Type-check the whole project |

## Architecture

A single TypeScript package. Each folder has one owner, so tasks can proceed in parallel without touching the same files.

```
src/
  contract/   types for the six operations, plus sample data   both coders, frozen
  engine/     normalization, fingerprints, comparison           coder 1
  registry/   canonical bytes, Merkle, keys, manifest, OTS      coder 2
  server/     index API over node:http and node:sqlite          coder 2
  web/        Register screen (coder 1), Verify screen (coder 2)
  cli/        evaluation runner                                 coder 1
```

Dependency rules:

1. `contract` imports nothing.
2. `engine` and `registry` import only `contract`, never each other.
3. `server` imports only `contract`. It is an untrusted index and does not need the engine.
4. `web` and `cli` are the only places that combine modules.
5. `contract` exports sample data so the website can be built before the engine exists.

Modules are imported through the aliases in `package.json` (`#contract`, `#engine`, `#registry`). A single package avoids workspaces: Node does not strip types from files under `node_modules`, so linked workspace packages would need a build step.

Working conventions:

- One branch per task, named after its Todoist id (for example `feat/h1-4-fingerprint`), merged into `main` through a small pull request.
- Changes to `src/contract/` require agreement from both coders.
- Tests live next to the code as `*.test.ts`.

## Documentation

| Document | Contents |
| --- | --- |
| [01-ogproof-unified-proposal.md](docs/01-ogproof-unified-proposal.md) | Current implementation proposal; takes precedence over the rest |
| [02-ogproof-project-overview.md](docs/02-ogproof-project-overview.md) | Problem statement and proposed solution |
| [03-ogproof-research-landscape.md](docs/03-ogproof-research-landscape.md) | Existing projects, base technologies and the gap ogproof covers |
| [04-ogproof-algorithms-by-layer.md](docs/04-ogproof-algorithms-by-layer.md) | Algorithm options for each layer and known attacks |
| [05-ogproof-mvp-summary.md](docs/05-ogproof-mvp-summary.md) | Short MVP summary, schedule and demo script |
| [06-ogproof-mvp-component-deep-dive.md](docs/06-ogproof-mvp-component-deep-dive.md) | Each MVP component in detail, with open decisions |
| [07-ogproof-mvp-diagram.excalidraw](docs/07-ogproof-mvp-diagram.excalidraw) | MVP diagram; open at [excalidraw.com](https://excalidraw.com) |

## License

[MIT](LICENSE)
