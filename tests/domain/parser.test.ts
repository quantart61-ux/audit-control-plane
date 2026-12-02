// Strict body parser = Tier 1 parse_body + _check_body_values (governance/audit.py), owner
// decisions 2 (entry_hash top level only) and 5 (typed codes).
import { describe, expect, it } from "vitest";
import { NonFinite, parseBody, type JsonObject } from "../../packages/domain/src/index.ts";

const enc = (s: string) => new Uint8Array(Buffer.from(s, "utf8"));
const code = (s: string | Uint8Array) => {
  const r = parseBody(typeof s === "string" ? enc(s) : s);
  return r.ok ? "OK" : r.error.code;
};
const value = (s: string): JsonObject => {
  const r = parseBody(enc(s));
  if (!r.ok) throw new Error(r.error.code);
  return r.value;
};

describe("accepts", () => {
  it("keeps integers exact as bigint, including above 2^53 and the int64 limits", () => {
    const v = value('{"a":9007199254740993,"b":-9223372036854775808,"c":9223372036854775807,"d":-0}');
    expect([v.get("a"), v.get("b"), v.get("c"), v.get("d")]).toEqual([9007199254740993n, -(2n ** 63n), 2n ** 63n - 1n, 0n]);
  });
  it("parses floats as numbers (-0.0, 1e308, 5e-324, underflow to 0)", () => {
    const v = value('{"a":-0.0,"b":1e308,"c":5e-324,"d":1e-400,"e":1.5E+2}');
    expect(Object.is(v.get("a"), -0)).toBe(true);
    expect([v.get("b"), v.get("c"), v.get("d"), v.get("e")]).toEqual([1e308, 5e-324, 0, 150]);
  });
  it("maps the exact {$nf} form to NonFinite and keeps the string NaN a string", () => {
    const v = value('{"a":{"$nf":"NaN"},"b":"NaN","c":[{"$nf":"+Inf"},{"$nf":"-Inf"}]}');
    expect(v.get("a")).toEqual(new NonFinite("NaN"));
    expect(v.get("b")).toBe("NaN");
    expect(v.get("c")).toEqual([new NonFinite("+Inf"), new NonFinite("-Inf")]);
  });
  it("decodes escapes, unicode and keeps key order", () => {
    const v = value('{"z":"\\u00e9\\n\\"","a":"é😀","m":[true,false,null]}');
    expect([...v.keys()]).toEqual(["z", "a", "m"]);
    expect(v.get("z")).toBe('é\n"');
    expect(v.get("a")).toBe("é😀");
    expect(v.get("m")).toEqual([true, false, null]);
  });
  it("accepts a nested key named entry_hash (owner decision 2)", () => {
    expect(code('{"event":{"entry_hash":"x"}}')).toBe("OK");
  });
});

describe("rejects", () => {
  it.each([
    ['{"a":1,"a":2}', "DUPLICATE_KEY"],
    ['{"a":{"b":{"x":1,"x":1}}}', "DUPLICATE_KEY"],
    ['{"a":1,"\\u0061":2}', "DUPLICATE_KEY"],
    ['{"a":1,"entry_hash":"x"}', "EMBEDDED_ENTRY_HASH"],
    ['{"a":NaN}', "INVALID_LITERAL"],
    ['{"a":Infinity}', "INVALID_LITERAL"],
    ['{"a":-Infinity}', "INVALID_LITERAL"],
    ['{"a":1e999}', "FLOAT_OVERFLOW"],
    ['{"a":-1e999}', "FLOAT_OVERFLOW"],
    ['{"a":9223372036854775808}', "INT64_OUT_OF_RANGE"],
    ['{"a":[-9223372036854775809]}', "INT64_OUT_OF_RANGE"],
    ['{"$x":1}', "FORBIDDEN_DOLLAR_KEY"],
    ['{"a":{"$nf":"nan"}}', "FORBIDDEN_DOLLAR_KEY"],
    ['{"a":{"$nf":"NaN","b":1}}', "FORBIDDEN_DOLLAR_KEY"],
    ['{"a":[{"$nf":1}]}', "FORBIDDEN_DOLLAR_KEY"],
    ["[1]", "INVALID_ROOT_TYPE"],
    ['"s"', "INVALID_ROOT_TYPE"],
    ['{"a":1,}', "INVALID_JSON"],
    ['{"a":01}', "INVALID_JSON"],
    ['{"a":1.}', "INVALID_JSON"],
    ['{"a":+1}', "INVALID_JSON"],
    ['{"a":"\u0001"}', "INVALID_JSON"],
    ['{"a":1} x', "INVALID_JSON"],
    ["{'a':1}", "INVALID_JSON"],
    ["", "INVALID_JSON"],
  ])("%s -> %s", (s, c) => expect(code(s)).toBe(c));

  it.each([
    [[0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xc3, 0x22, 0x7d], "truncated sequence"],
    [[0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xc0, 0xaf, 0x22, 0x7d], "overlong"],
    [[0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xed, 0xa0, 0x80, 0x22, 0x7d], "encoded surrogate"],
    [[0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xe0, 0x80, 0xaf, 0x22, 0x7d], "overlong 3-byte"],
    [[0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xf0, 0x80, 0x80, 0xaf, 0x22, 0x7d], "overlong 4-byte"],
    [[0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xf4, 0x90, 0x80, 0x80, 0x22, 0x7d], "above U+10FFFF"],
  ])("invalid UTF-8 (%s) -> INVALID_UTF8", (bytes) => expect(code(new Uint8Array(bytes))).toBe("INVALID_UTF8"));

  it("reports the FIRST problem in document order, as Python json does", () => {
    expect(code('{"a":1e999,"a":2}')).toBe("FLOAT_OVERFLOW");     // value parsed before the object closes
    expect(code('{"a":1,"a":1e999}')).toBe("FLOAT_OVERFLOW");     // duplicates are checked at close
    expect(code('{"a":99999999999999999999,"a":1}')).toBe("DUPLICATE_KEY"); // int range is checked after parsing
  });
});

describe("nesting", () => {
  const deep = (d: number) => `{"a":${"[".repeat(d)}${"]".repeat(d)}}`;
  it("accepts the depth Tier 1's writer can produce (orjson stops near 254)", () => {
    expect(code(deep(300))).toBe("OK");
  });
  it("returns NESTING_TOO_DEEP instead of throwing, even far beyond the limit", () => {
    expect(code(deep(901))).toBe("NESTING_TOO_DEEP");
    expect(code(deep(200000))).toBe("NESTING_TOO_DEEP");
  });
  it("the root {\"$nf\": ...} form stays an object, as in Tier 1", () => {
    expect(code('{"$nf":"NaN"}')).toBe("OK");
  });
  it("when two value rules are broken, reports the one Tier 1's LIFO walk finds first", () => {
    expect(code('{"a":{"$x":1},"b":9223372036854775808}')).toBe("INT64_OUT_OF_RANGE");
    expect(code('{"b":9223372036854775808,"a":{"$x":1}}')).toBe("FORBIDDEN_DOLLAR_KEY");
  });
});
