# Index server

`src/server/` is the untrusted index described in section 6 of [contract.md](contract.md). It stores manifests and returns candidates by global fingerprint distance. It never decides whether a photo matches: clients verify every candidate with `verifyManifest` and compare locally.

## Running

```sh
npm start            # or npm run dev:server, which reloads on changes
```

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Listening port |
| `HOST` | `0.0.0.0` | Listening address; the default is reachable from other devices on the network |
| `OGPROOF_DB` | `data/ogproof.db` | SQLite database file, created if missing; `*.db` is ignored by git |

Databases created by earlier builds are migrated at startup; records and proofs are kept.

A request whose URL cannot be parsed gets a 400 response. Every route is served at the root and under `/api`, which the Vite dev server proxies unchanged. Responses allow any origin (CORS), so a page served elsewhere on the network can call the server directly.

## Routes

| Route | Result |
| --- | --- |
| `POST /manifests` | `Result<RegistrationReceipt>`. 201 when created, 200 when the id already exists, 400 for an invalid manifest, 413 over 1 MiB |
| `GET /search` | `Result<SearchResponse>`. 200, or 400 for a malformed query |
| `GET /health` | `{ "ok": true }` |

Registration parses the body rejecting duplicate JSON keys, then checks structure, profile, policy ranges, Merkle root, signature and registration id with `checkManifestIntegrity`. Any valid policy is accepted: the server has no frozen policy, and clients compare the manifest's policy with their own. A retry of an existing id is validated again and returns the original `receivedAt` and current timestamp state without storing a second record.

Search requires exactly the six query parameters of the contract. It filters by `profileId`, `profileVersion` and `gridSize`, keeps candidates within `maxDistance`, sorts by Hamming distance and then registration id, and returns at most `limit` (1 to 20). `truncated` is true when more candidates were eligible. An unknown profile returns an empty list, not an error.

## Rate limits and exposure

The API has no authentication. Each client may register 30 manifests and run 120 searches per minute; beyond that the server answers 429 with `Retry-After` and an `ok: false` result (`registration_rejected` for registration, `invalid_response` for search). Counters live in memory, per process, keyed by the socket address, or by the `Fly-Client-IP` header when the server runs on fly.io (`FLY_APP_NAME` is set); elsewhere that header is ignored because a client could forge it.

Everything registered is public. A manifest carries no photo, but its 64 regional descriptors give the mean and spread of color per region, enough to reconstruct a coarse color sketch of the photo, and the signer's public key links all registrations made with one device key. Register only test photos on the public instance.

## Timestamps

On the first registration of an id, the server submits the decoded registration id to the OpenTimestamps calendars before answering. The receipt's `reportedTimestamp` is `pending` when at least one calendar accepted it and `error` when none did; the manifest is registered either way. A proof with no usable attestation is discarded and reported as `error`. A record without proof is stamped again, at most once a minute, when the same manifest is resubmitted and in the periodic run; its id and `receivedAt` do not change. The record is stored before its first stamp request, and each retry is reserved in SQLite just before the calendars are called, so concurrent requests never stamp the same record twice within that minute. While the first request runs, a concurrent resubmission reports `error` with the message `Timestamp request in progress`, since the contract has no state for it. An upgrade only replaces the pending proof it started from, so a slower run cannot overwrite a newer or confirmed proof, and periodic runs never overlap. Every ten minutes, and once at startup, the server retries those records and asks the calendars to upgrade pending proofs, recording `confirmed` when a Bitcoin attestation arrives. Search candidates carry the current proof as `timestampEvidence`.

The reported state is advisory. `confirmed` means the proof claims a Bitcoin block; only the client's timestamp verifier checks it against block headers.

## Deployment

The demo instance runs on fly.io at https://ogproof-index.fly.dev (app `ogproof-index`, region `iad`, the closest available to Buenos Aires). `fly.toml` mounts the `ogproof_data` volume at `/data` for the SQLite file and keeps exactly one machine running: SQLite cannot be shared between machines, and the periodic timestamp upgrade needs the process alive. The `Dockerfile` installs production dependencies only and runs the TypeScript sources with Node 24.

```sh
fly deploy --app ogproof-index --ha=false
fly logs --app ogproof-index
```

`--ha=false` is required on every deploy; without it fly.io creates a second machine with its own empty volume.

## Not done

- Serving the website from the same origin. The server allows any origin, so the website can call it from wherever it is served.
