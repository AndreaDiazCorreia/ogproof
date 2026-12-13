import assert from "node:assert/strict";
import { test } from "node:test";
import { VECTORS } from "../../tests/fixtures/hamming-vectors.ts";
import { hammingDistance } from "./dhash.ts";

test("hammingDistance counts differing bits over all 64", () => {
  for (const [a, b, expected] of VECTORS) {
    assert.equal(hammingDistance(a, b), expected, `${a} ${b}`);
    assert.equal(hammingDistance(b, a), expected);
  }
});
