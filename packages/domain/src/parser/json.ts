// Strict JSON for audit log v2 bodies, matching Tier 1 (paranoid-audit-infra governance/audit.py):
// parse_body = json.loads(utf-8 strict, duplicate keys rejected when an object closes, NaN /
// Infinity rejected, overflowing floats rejected) then: root is an object, no top-level
// "entry_hash"; then _check_body_values: integers in signed 64 bits, `$` keys only as the exact
// one-key {"$nf": "NaN"|"+Inf"|"-Inf"}. Errors come back in that order. Never throws.
import { domainError, err, ok, type DomainError, type Result } from "../errors/result.ts";
import { NonFinite, type NonFiniteKind } from "../value-objects/non-finite.ts";
import { decodeUtf8 } from "./utf8.ts";

export type JsonValue = null | boolean | string | number | bigint | NonFinite | JsonValue[] | JsonObject;
export type JsonObject = Map<string, JsonValue>;

const INT_MIN = -(2n ** 63n);
const INT_MAX = 2n ** 63n - 1n;
const MAX_DEPTH = 900; // Python's json recursion limit is about 1000 frames; see README residuals
const NUMBER = /-?(?:0|[1-9][0-9]*)(\.[0-9]+)?([eE][-+]?[0-9]+)?/y;

class Fail {
  readonly error: DomainError;
  constructor(error: DomainError) {
    this.error = error;
  }
}

class Parser {
  i = 0;
  readonly s: string;
  constructor(s: string) {
    this.s = s;
  }

  fail(code: DomainError["code"], detail: string): Fail {
    return new Fail(domainError(code, `${detail} at char ${this.i}`));
  }
  ws(): void {
    while (this.i < this.s.length) {
      const c = this.s.charCodeAt(this.i);
      if (c !== 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) break;
      this.i++;
    }
  }
  value(depth: number): JsonValue | Fail {
    if (depth > MAX_DEPTH) return this.fail("NESTING_TOO_DEEP", "nesting too deep");
    this.ws();
    const c = this.s[this.i];
    if (c === "{") return this.object(depth);
    if (c === "[") return this.array(depth);
    if (c === '"') return this.string();
    for (const [lit, v] of [["null", null], ["true", true], ["false", false]] as const) {
      if (this.s.startsWith(lit, this.i)) { this.i += lit.length; return v; }
    }
    for (const lit of ["NaN", "Infinity", "-Infinity"]) {
      if (this.s.startsWith(lit, this.i)) return this.fail("INVALID_LITERAL", `non-standard constant ${lit}`);
    }
    return this.number();
  }
  number(): JsonValue | Fail {
    NUMBER.lastIndex = this.i;
    const m = NUMBER.exec(this.s);
    if (m === null) return this.fail("INVALID_JSON", "expecting value");
    const text = m[0];
    this.i += text.length;
    if (m[1] === undefined && m[2] === undefined) return BigInt(text);
    const f = Number(text);
    if (!Number.isFinite(f)) return this.fail("FLOAT_OVERFLOW", `float out of range: ${text}`);
    return f;
  }
  string(): string | Fail {
    this.i++; // opening quote
    let out = "";
    let start = this.i;
    for (;;) {
      if (this.i >= this.s.length) return this.fail("INVALID_JSON", "unterminated string");
      const c = this.s.charCodeAt(this.i);
      if (c === 0x22) { out += this.s.slice(start, this.i); this.i++; return out; }
      if (c < 0x20) return this.fail("INVALID_JSON", "control character in string");
      if (c !== 0x5c) { this.i++; continue; }
      out += this.s.slice(start, this.i);
      const e = this.s[this.i + 1];
      const simple: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
      if (e !== undefined && e in simple) { out += simple[e]; this.i += 2; }
      else if (e === "u" && /^[0-9a-fA-F]{4}$/.test(this.s.slice(this.i + 2, this.i + 6))) {
        out += String.fromCharCode(parseInt(this.s.slice(this.i + 2, this.i + 6), 16));
        this.i += 6;
      } else return this.fail("INVALID_JSON", "invalid escape");
      start = this.i;
    }
  }
  array(depth: number): JsonValue[] | Fail {
    this.i++;
    const out: JsonValue[] = [];
    this.ws();
    if (this.s[this.i] === "]") { this.i++; return out; }
    for (;;) {
      const v = this.value(depth + 1);
      if (v instanceof Fail) return v;
      out.push(v);
      this.ws();
      const c = this.s[this.i];
      if (c === ",") { this.i++; continue; }
      if (c === "]") { this.i++; return out; }
      return this.fail("INVALID_JSON", "expecting ',' or ']'");
    }
  }
  object(depth: number): JsonObject | Fail {
    this.i++;
    const pairs: [string, JsonValue][] = [];
    this.ws();
    if (this.s[this.i] === "}") { this.i++; return new Map(); }
    for (;;) {
      this.ws();
      if (this.s[this.i] !== '"') return this.fail("INVALID_JSON", "expecting property name");
      const k = this.string();
      if (k instanceof Fail) return k;
      this.ws();
      if (this.s[this.i] !== ":") return this.fail("INVALID_JSON", "expecting ':'");
      this.i++;
      const v = this.value(depth + 1);
      if (v instanceof Fail) return v;
      pairs.push([k, v]);
      this.ws();
      const c = this.s[this.i];
      if (c === ",") { this.i++; continue; }
      if (c !== "}") return this.fail("INVALID_JSON", "expecting ',' or '}'");
      this.i++;
      const map: JsonObject = new Map();
      for (const [pk, pv] of pairs) { // duplicates are found when the object closes, as Python's hook
        if (map.has(pk)) return this.fail("DUPLICATE_KEY", `duplicate key ${JSON.stringify(pk)}`);
        map.set(pk, pv);
      }
      return map;
    }
  }
}

const NF: ReadonlySet<string> = new Set(["NaN", "+Inf", "-Inf"]);

/** Exact port of Tier 1 _check_body_values: a LIFO stack walk, so that when a body breaks both
 *  rules the SAME error is reported first. */
function checkValues(root: JsonValue): DomainError | null {
  const stack: JsonValue[] = [root];
  while (stack.length > 0) {
    const o = stack.pop() as JsonValue;
    if (typeof o === "bigint") {
      if (o < INT_MIN || o > INT_MAX) return domainError("INT64_OUT_OF_RANGE", "integer outside the signed 64-bit range");
    } else if (o instanceof Map) {
      const dollar = [...o.keys()].filter((k) => k.startsWith("$"));
      const nf = o.get("$nf");
      if (dollar.length > 0 && !(o.size === 1 && dollar[0] === "$nf" && typeof nf === "string" && NF.has(nf))) {
        return domainError("FORBIDDEN_DOLLAR_KEY", "`$` key other than the exact {\"$nf\": NaN|+Inf|-Inf} form");
      }
      stack.push(...o.values());
    } else if (Array.isArray(o)) {
      stack.push(...o);
    }
  }
  return null;
}

/** After checkValues passed: {"$nf": ...} below the root becomes NonFinite. */
function convert(v: JsonValue): JsonValue {
  if (Array.isArray(v)) return v.map(convert);
  if (v instanceof Map) {
    const nf = v.get("$nf");
    if (v.size === 1 && typeof nf === "string" && NF.has(nf)) return new NonFinite(nf as NonFiniteKind);
    return new Map([...v].map(([k, x]) => [k, convert(x)] as [string, JsonValue]));
  }
  return v;
}

export function parseBody(body: Uint8Array): Result<JsonObject, DomainError> {
  const text = decodeUtf8(body);
  if (text === null) return err(domainError("INVALID_UTF8", "body is not valid UTF-8"));
  const p = new Parser(text);
  const v = p.value(0);
  if (v instanceof Fail) return err(v.error);
  p.ws();
  if (p.i !== text.length) return err(domainError("INVALID_JSON", `extra data at char ${p.i}`));
  if (!(v instanceof Map)) return err(domainError("INVALID_ROOT_TYPE", "body is not an object"));
  if (v.has("entry_hash")) return err(domainError("EMBEDDED_ENTRY_HASH", "entry_hash key inside body"));
  const bad = checkValues(v);
  if (bad !== null) return err(bad);
  // the root stays an object even in the exact {"$nf": ...} form (Tier 1 accepts it as a dict)
  return ok(new Map([...v].map(([k, x]) => [k, convert(x)] as [string, JsonValue])));
}
