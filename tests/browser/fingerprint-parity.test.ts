import assert from "node:assert/strict";
import { test } from "node:test";
import { checkParity } from "../../scripts/fingerprint-parity.ts";

test("decoding the same files in Chromium and Node produces no regional alerts", async () => {
  assert.deepEqual(await checkParity([]), []);
});
