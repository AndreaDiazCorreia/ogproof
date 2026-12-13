import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { canonicalize } from "./jcs.ts";

describe("canonicalize", () => {
  it("sorts keys recursively by UTF-16 code units", () => {
    assert.equal(canonicalize({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: null } }), '{"a":{"c":null,"d":[3,{"y":2,"z":1}]},"b":1}');
    assert.equal(canonicalize({ "\u20ac": 1, "\r": 2, "\ud83d\ude00": 3, "1": 4 }), '{"\\r":2,"1":4,"\u20ac":1,"\ud83d\ude00":3}');
  });

  it("serializes numbers as RFC 8785 does", () => {
    assert.equal(canonicalize([1.0, -0, 0.1, 1e21, 1e-7, 123456789012345680000, 5e-324]), "[1,0,0.1,1e+21,1e-7,123456789012345680000,5e-324]");
  });

  it("escapes only what JSON requires", () => {
    assert.equal(canonicalize("\u0000\u001f\"\\/\u00e9"), '"\\u0000\\u001f\\"\\\\/\u00e9"');
  });

  it("rejects values outside I-JSON", () => {
    assert.throws(() => canonicalize(Number.NaN), TypeError);
    assert.throws(() => canonicalize(Number.POSITIVE_INFINITY), TypeError);
    assert.throws(() => canonicalize({ a: undefined }), TypeError);
    assert.throws(() => canonicalize("\ud800"), TypeError);
    assert.throws(() => canonicalize(new Date(0)), TypeError);
    assert.throws(() => canonicalize([1, , 2]), TypeError);
  });
});
