import assert from "node:assert/strict";
import { test } from "node:test";
import { hammingDistance } from "./dhash.ts";

// Repeated in src/server/routes/search.test.ts, whose copy must agree.
const VECTORS = [
  ["0000000000000000", "0000000000000000", 0],
  ["0000000000000000", "ffffffffffffffff", 64],
  ["8000000000000000", "0000000000000001", 2],
  ["0f0f0f0f0f0f0f0f", "f0f0f0f0f0f0f0f0", 64],
  ["123456789abcdef0", "123456789abcdef1", 1],
] as const;

test("hammingDistance counts differing bits over all 64", () => {
  for (const [a, b, expected] of VECTORS) {
    assert.equal(hammingDistance(a, b), expected, `${a} ${b}`);
    assert.equal(hammingDistance(b, a), expected);
  }
});
