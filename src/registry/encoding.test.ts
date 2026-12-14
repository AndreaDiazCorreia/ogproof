import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decodeBase64Url, encodeBase64Url } from "./encoding.ts";

describe("base64url", () => {
  it("round-trips and rejects non-canonical text", () => {
    const bytes = Uint8Array.of(0xfb, 0xff, 0x00, 0x01);
    assert.equal(encodeBase64Url(bytes), "-_8AAQ");
    assert.deepEqual(decodeBase64Url("-_8AAQ"), bytes);
    assert.equal(decodeBase64Url("-_8AAR"), null);
    assert.equal(decodeBase64Url("-_8AAQ=="), null);
  });
});
