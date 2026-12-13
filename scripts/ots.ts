// Stamps a file's SHA-256 with OpenTimestamps and checks the proof. Usage:
//   node scripts/ots.ts stamp <file> [proof.ots]
//   node scripts/ots.ts upgrade <proof.ots>
//   node scripts/ots.ts status <proof.ots> [file]
import { readFile, writeFile } from "node:fs/promises";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { inspectOtsProof, type OtsStatus, stampDigest, upgradeOtsProof } from "#registry";

function printStatus(status: OtsStatus): void {
  switch (status.status) {
    case "pending":
      console.log(`status: pending (${status.calendars.join(", ")})`);
      break;
    case "confirmed":
      for (const { height, merkleRoot } of status.bitcoin) {
        console.log(`status: confirmed in Bitcoin block ${height}, merkle root ${merkleRoot}`);
      }
      break;
    case "error":
      console.log(`status: error (${status.message})`);
      process.exitCode = 1;
      break;
  }
}

const [command, first, second] = process.argv.slice(2);

if (command === "stamp" && first) {
  const digest = sha256(await readFile(first));
  const target = second ?? `${first}.ots`;
  const result = await stampDigest(digest);
  await writeFile(target, result.proof, { flag: "wx" });
  console.log(`digest: ${bytesToHex(digest)}`);
  console.log(`proof: ${target}`);
  console.log(`accepted: ${result.accepted.join(", ")}`);
  for (const { calendar, message } of result.rejected) console.log(`rejected: ${calendar} (${message})`);
  printStatus(inspectOtsProof(result.proof, digest));
} else if (command === "upgrade" && first) {
  const result = await upgradeOtsProof(await readFile(first));
  if (result.changed) await writeFile(first, result.proof);
  console.log(result.changed ? "proof upgraded" : "no new attestations");
  printStatus(inspectOtsProof(result.proof));
} else if (command === "status" && first) {
  const expected = second ? sha256(await readFile(second)) : undefined;
  printStatus(inspectOtsProof(await readFile(first), expected));
} else {
  console.error("usage: node scripts/ots.ts stamp <file> [proof.ots] | upgrade <proof.ots> | status <proof.ots> [file]");
  process.exitCode = 2;
}
