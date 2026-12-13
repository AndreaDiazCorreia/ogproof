/**
 * RFC 8785 JSON Canonicalization Scheme. ECMAScript number and string serialization
 * is what RFC 8785 specifies, so JSON.stringify is used for primitives.
 */
export function canonicalize(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) throw new TypeError("JCS: non-finite number");
      return JSON.stringify(value);
    case "string":
      if (!value.isWellFormed()) throw new TypeError("JCS: lone surrogate in string");
      return JSON.stringify(value);
    case "object": {
      if (Array.isArray(value)) return `[${Array.from(value, canonicalize).join(",")}]`;
      const prototype: unknown = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null) {
        throw new TypeError("JCS: only plain objects are supported");
      }
      const record = value as Record<string, unknown>;
      const members = Object.keys(record)
        .sort()
        .map((key) => `${canonicalize(key)}:${canonicalize(record[key])}`);
      return `{${members.join(",")}}`;
    }
    default:
      throw new TypeError(`JCS: unsupported value of type ${typeof value}`);
  }
}

export function canonicalBytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(canonicalize(value));
}
