import { fileURLToPath } from "node:url";

export const BLOCK_LENGTH = 1023;
export const RAW_CAPACITY = 1024;
export const SIGNATURE_BITS = 768;
export const TABLE_T = [20, 24, 25, 26, 27] as const;

export type PayloadFields = {
  signature: number;
  content: number;
  helper: number;
  framing: number;
};

export type Fit = {
  payload: number;
  capacity: number;
  fits: boolean;
  padding: number;
  missing: number;
};

export type Variant = {
  name: string;
  fields: PayloadFields;
};

export const VARIANTS: readonly Variant[] = [
  { name: "C, fixed quantization", fields: { signature: SIGNATURE_BITS, content: 0, helper: 0, framing: 0 } },
  { name: "A, 64-bit descriptor", fields: { signature: SIGNATURE_BITS, content: 64, helper: 0, framing: 0 } },
  { name: "A, 128-bit descriptor", fields: { signature: SIGNATURE_BITS, content: 128, helper: 0, framing: 0 } },
  { name: "A, 256-bit descriptor", fields: { signature: SIGNATURE_BITS, content: 256, helper: 0, framing: 0 } },
  { name: "B, BCH(127, 64) helper", fields: { signature: SIGNATURE_BITS, content: 0, helper: 63, framing: 0 } },
  { name: "B, BCH(255, 131) helper", fields: { signature: SIGNATURE_BITS, content: 0, helper: 124, framing: 0 } },
  { name: "Hypothetical 32-bit helper", fields: { signature: SIGNATURE_BITS, content: 0, helper: 32, framing: 0 } },
];

function isPowerOfTwoMinusOne(n: number): boolean {
  let p = 1;
  while (p <= n) p *= 2;
  return p === n + 1;
}

function assertPrimitiveLength(n: number): void {
  if (!Number.isSafeInteger(n) || n < 3 || !isPowerOfTwoMinusOne(n)) {
    throw new RangeError(`block length must be 2^m - 1 with m >= 2, got ${n}`);
  }
}

function assertBits(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative integer, got ${value}`);
  }
}

export function cyclotomicCoset(i: number, n: number): number[] {
  assertPrimitiveLength(n);
  const coset: number[] = [];
  let x = ((i % n) + n) % n;
  while (!coset.includes(x)) {
    coset.push(x);
    x = (x * 2) % n;
  }
  return coset;
}

export function parityBits(n: number, t: number): number {
  assertPrimitiveLength(n);
  if (!Number.isInteger(t) || t < 1 || 2 * t >= n) {
    throw new RangeError(`t must be an integer in [1, ${Math.floor((n - 1) / 2)}], got ${t}`);
  }
  const roots = new Set<number>();
  for (let i = 1; i <= 2 * t; i++) {
    for (const r of cyclotomicCoset(i, n)) roots.add(r);
  }
  return roots.size;
}

export function dimension(n: number, t: number): number {
  return n - parityBits(n, t);
}

export function payloadBits(fields: PayloadFields): number {
  for (const [name, value] of Object.entries(fields)) assertBits(name, value);
  return fields.signature + fields.content + fields.helper + fields.framing;
}

export function wholeBytes(capacity: number): number {
  assertBits("capacity", capacity);
  return capacity - (capacity % 8);
}

export function fit(fields: PayloadFields, capacity: number): Fit {
  assertBits("capacity", capacity);
  const payload = payloadBits(fields);
  const fits = payload <= capacity;
  return {
    payload,
    capacity,
    fits,
    padding: fits ? capacity - payload : 0,
    missing: fits ? 0 : payload - capacity,
  };
}

// Dimension shrinks as t grows, so the first t that does not fit ends the search.
export function largestCorrectableErrors(fields: PayloadFields, n = BLOCK_LENGTH): number | null {
  const payload = payloadBits(fields);
  let best: number | null = null;
  for (let t = 1; 2 * t < n; t++) {
    if (dimension(n, t) < payload) break;
    best = t;
  }
  return best;
}

function onlySignature(extra: Partial<PayloadFields> = {}): PayloadFields {
  return { signature: SIGNATURE_BITS, content: 0, helper: 0, framing: 0, ...extra };
}

export function report(): string {
  const lines: string[] = [];
  const row = (cells: (string | number)[]) => lines.push(`| ${cells.join(" | ")} |`);

  lines.push(`Binary primitive narrow-sense BCH, n = ${BLOCK_LENGTH}, over ${RAW_CAPACITY} raw bits.`, "");
  row(["t", "Parity", "k", `Left after ${SIGNATURE_BITS} bits`]);
  row(["---:", "---:", "---:", "---:"]);
  for (const t of TABLE_T) {
    const k = dimension(BLOCK_LENGTH, t);
    row([t, BLOCK_LENGTH - k, k, k - SIGNATURE_BITS]);
  }

  const k25 = dimension(BLOCK_LENGTH, 25);
  const cases: [string, Fit][] = [
    ["Exact fit", fit(onlySignature({ framing: k25 - SIGNATURE_BITS }), k25)],
    ["One bit too long", fit(onlySignature({ framing: k25 - SIGNATURE_BITS + 1 }), k25)],
    ["Signature, whole-byte API", fit(onlySignature(), wholeBytes(k25))],
    ["Signature and 32-bit helper", fit(onlySignature({ helper: 32 }), k25)],
  ];
  lines.push("", `Boundary cases at t = 25 (k = ${k25}).`, "");
  row(["Case", "Payload", "Capacity", "Fits", "Padding", "Missing"]);
  row(["---", "---:", "---:", "---", "---:", "---:"]);
  for (const [name, f] of cases) row([name, f.payload, f.capacity, f.fits ? "yes" : "no", f.padding, f.missing]);

  lines.push("", "Largest t a single block allows for each variant.", "");
  row(["Variant", "Payload", "Largest t", `Missing at t = 25`]);
  row(["---", "---:", "---:", "---:"]);
  for (const v of VARIANTS) {
    const t = largestCorrectableErrors(v.fields);
    row([v.name, payloadBits(v.fields), t ?? "none", fit(v.fields, k25).missing]);
  }
  return lines.join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(report());
}
