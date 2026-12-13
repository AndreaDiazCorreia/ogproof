# OpenTimestamps

`src/registry/opentimestamps/` stamps a SHA-256 digest with OpenTimestamps calendars and reads the resulting `.ots` proof: `format.ts` parses and writes proofs, `calendar.ts` talks to calendars, and `verify.ts` reads attestations and checks them against block headers. It has no OpenTimestamps dependency and runs in Node and in the browser. The proof is evidence kept next to a record, never inside the signed bytes.

## Stamping from the command line

```sh
node scripts/ots.ts stamp <file> [proof.ots]
```

Hashes the file with SHA-256, submits it to the four public calendars and writes the proof to `<file>.ots` unless another path is given. It refuses to overwrite an existing proof. A random 16-byte nonce is appended before hashing, so calendars never see the digest itself. The command fails only if no calendar accepts the digest; calendars that fail are listed as `rejected`.

## Checking for confirmation

A new proof is `pending`: the calendars have the digest but it is not yet in a Bitcoin block. Confirmation usually takes a few hours.

```sh
node scripts/ots.ts upgrade <proof.ots>
node scripts/ots.ts status <proof.ots> [file]
```

`upgrade` asks each calendar named in the proof for its completed path and rewrites the file only when something new arrives. Repeat it until the status is `confirmed`. Only the hosts in `DEFAULT_UPGRADE_CALENDARS` are contacted; pending attestations naming any other host are ignored. `status` reads the proof without network access and, given the original file, checks that the proof belongs to it.

## States

| State | Meaning |
| --- | --- |
| `pending` | At least one calendar holds the digest; no Bitcoin attestation yet. |
| `confirmed` | The proof claims a Bitcoin block height. `inspectOtsProof` does not check the chain. |
| `error` | The proof is malformed, uses an unsupported operation, or does not match the expected digest. |

`createTimestampVerifier` implements the contract's `verifyTimestamp`. Given a function that returns the block header for a height, it compares the header's merkle root with the one the proof commits to and returns `confirmed` with block hash and time, `error` on mismatch, or `not_checked` with `verification_unavailable` when the header cannot be fetched.

`verifyBlockHeader` makes a header source safe to use for this: given the 80-byte header in hex and the block hash, it checks that the header hashes to that block, that the hash meets the header's target, and that the target carries at least `DEFAULT_MINIMUM_DIFFICULTY` (10^12, mainnet difficulty in 2017). The merkle root and time it returns are then bound to the block hash, so the source is only trusted for which block sits at a height. Older blocks fall below that floor and are reported as `not_checked`. The website looks headers up on mempool.space (`src/web/index/block-source.ts`) on every check, without caching, since the block at a height can change in a reorganization. mempool.space remains trusted for which block is on the main chain at a height; a full Bitcoin client is out of scope.

## Limits

- Only SHA-256 file digests and the `sha1`, `ripemd160`, `sha256`, `keccak256`, `append` and `prepend` operations are supported, which covers proofs produced by the public calendars.
- Calendars may reject browser requests (CORS). In that case the website has to stamp and upgrade through the index server.
- Compatibility with the reference `ots` client has not been checked yet.
