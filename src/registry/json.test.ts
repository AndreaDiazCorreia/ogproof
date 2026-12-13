import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseJsonStrict } from "./json.ts";

describe("parseJsonStrict", () => {
  it("parses valid JSON like JSON.parse", () => {
    const text = '{"a":[1,{"b":"x\\"y","c":{}}],"d":"{\\"a\\":1,\\"a\\":2}","e":null}';
    assert.deepEqual(parseJsonStrict(text), JSON.parse(text));
  });

  it("allows the same key in different objects", () => {
    assert.deepEqual(parseJsonStrict('[{"a":1},{"a":2},{"x":{"a":3}}]'), [{ a: 1 }, { a: 2 }, { x: { a: 3 } }]);
  });

  it("rejects duplicate keys at any depth, including escaped spellings", () => {
    assert.throws(() => parseJsonStrict('{"a":1,"a":2}'), SyntaxError);
    assert.throws(() => parseJsonStrict('{"x":[{"b":1,"c":2,"b":3}]}'), SyntaxError);
    assert.throws(() => parseJsonStrict('{"a":1,"\\u0061":2}'), SyntaxError);
  });

  it("rejects invalid JSON", () => {
    assert.throws(() => parseJsonStrict('{"a":1,}'), SyntaxError);
  });
});
