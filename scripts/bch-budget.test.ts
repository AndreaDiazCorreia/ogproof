import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  BLOCK_LENGTH,
  SIGNATURE_BITS,
  TABLE_T,
  cyclotomicCoset,
  dimension,
  fit,
  largestCorrectableErrors,
  parityBits,
  wholeBytes,
} from "./bch-budget.ts";

const signatureOnly = { signature: SIGNATURE_BITS, content: 0, helper: 0, framing: 0 };

test("cyclotomic cosets modulo 15 match the textbook partition", () => {
  assert.deepEqual(cyclotomicCoset(1, 15), [1, 2, 4, 8]);
  assert.deepEqual(cyclotomicCoset(3, 15), [3, 6, 12, 9]);
  assert.deepEqual(cyclotomicCoset(5, 15), [5, 10]);
  assert.deepEqual(cyclotomicCoset(0, 15), [0]);
});

test("dimensions match known BCH codes", () => {
  for (const [n, t, k] of [
    [15, 1, 11],
    [15, 2, 7],
    [15, 3, 5],
    [31, 2, 21],
    [127, 10, 64],
    [255, 18, 131],
  ] as const) {
    assert.equal(dimension(n, t), k, `BCH(${n}, t = ${t})`);
  }
});

test("parity for n = 1023 matches the bit budget", () => {
  const expected = { 20: 195, 24: 235, 25: 245, 26: 255, 27: 265 };
  for (const t of TABLE_T) assert.equal(parityBits(BLOCK_LENGTH, t), expected[t]);
});

test("the bit budget table in uov-signature.md matches the computation", async () => {
  const doc = await readFile(new URL("../docs/research/uov-signature.md", import.meta.url), "utf8");
  const rows = [...doc.matchAll(/^\| (\d+) \| (\d+) \| (\d+) \| ([−-]?\d+) \|$/gm)].map((m) =>
    m.slice(1, 5).map((v) => Number(v.replace("−", "-"))),
  );
  assert.deepEqual(
    rows,
    TABLE_T.map((t) => {
      const k = dimension(BLOCK_LENGTH, t);
      return [t, BLOCK_LENGTH - k, k, k - SIGNATURE_BITS];
    }),
  );
});

test("boundary cases at t = 25", () => {
  const k = dimension(BLOCK_LENGTH, 25);
  assert.deepEqual(fit({ ...signatureOnly, framing: k - SIGNATURE_BITS }, k), {
    payload: 778,
    capacity: 778,
    fits: true,
    padding: 0,
    missing: 0,
  });
  assert.equal(fit({ ...signatureOnly, framing: k - SIGNATURE_BITS + 1 }, k).missing, 1);
  assert.equal(wholeBytes(k), 776);
  assert.equal(fit(signatureOnly, wholeBytes(k)).padding, 8);
  assert.equal(fit({ ...signatureOnly, helper: 32 }, k).missing, 22);
});

test("largest correctable errors per payload", () => {
  assert.equal(largestCorrectableErrors(signatureOnly), 26);
  assert.equal(largestCorrectableErrors({ ...signatureOnly, content: 64 }), 19);
  assert.equal(largestCorrectableErrors({ ...signatureOnly, content: 128 }), 12);
  assert.equal(largestCorrectableErrors({ ...signatureOnly, helper: 63 }), 19);
  assert.equal(largestCorrectableErrors({ ...signatureOnly, helper: 124 }), 13);
  assert.equal(largestCorrectableErrors({ ...signatureOnly, helper: 32 }), 22);
  assert.equal(largestCorrectableErrors({ ...signatureOnly, content: 256 }), null);
});

test("invalid parameters are rejected", () => {
  assert.throws(() => parityBits(1000, 5), RangeError);
  assert.throws(() => parityBits(2 ** 32, 5), RangeError);
  assert.throws(() => parityBits(2 ** 49, 5), RangeError);
  assert.throws(() => parityBits(1023, 0), RangeError);
  assert.throws(() => parityBits(1023, 512), RangeError);
  assert.throws(() => fit({ ...signatureOnly, helper: -1 }, 778), RangeError);
  assert.throws(() => fit(signatureOnly, 1.5), RangeError);
});
