// Line framing and entry hash, in Tier 1's order (paranoid-audit-infra governance/audit.py
// split_line + _hash_bytes; owner decision 6: same order of checks).
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GENESIS, entryHash, splitLine, splitLines, type Sha256HexFn } from "../../packages/domain/src/index.ts";

const sha: Sha256HexFn = (chunks) => {
  const h = createHash("sha256");
  for (const c of chunks) h.update(c);
  return h.digest("hex");
};
const b = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));
const H = "a".repeat(64);

describe("splitLines", () => {
  it("empty input is zero lines", () => {
    expect(splitLines(new Uint8Array())).toEqual({ ok: true, value: [] });
  });
  it("keeps each 0x0A and reports a final chunk without one as its own line", () => {
    const r = splitLines(b('{"a":1}\n{"b":2'));
    expect(r.ok && r.value.map((l) => Buffer.from(l).toString("latin1"))).toEqual(['{"a":1}\n', '{"b":2']);
  });
  it("does not split on 0x0D", () => {
    const r = splitLines(b("x\r\ny\n"));
    expect(r.ok && r.value.length).toBe(2);
  });
});

describe("splitLine (Tier 1 order: torn, 0x0D, extra 0x0A, suffix)", () => {
  const good = `{"a":1,"entry_hash":"${H}"}\n`;
  it("returns body = bytes before the suffix + '}' and the hash", () => {
    const r = splitLine(b(good));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(Buffer.from(r.value.body).toString("latin1")).toBe('{"a":1}');
      expect(r.value.entryHash).toBe(H);
    }
  });
  it.each([
    ["no final 0x0A", `{"a":1,"entry_hash":"${H}"}`, "TORN_LINE"],
    ["0x0D anywhere", `{"a":"\r","entry_hash":"${H}"}\n`, "CRLF_REJECTED"],
    ["CRLF ending", `{"a":1,"entry_hash":"${H}"}\r\n`, "CRLF_REJECTED"],
    ["torn AND 0x0D: torn wins (Tier 1 order)", `{"a":"\r","entry_hash":"${H}"}`, "TORN_LINE"],
    ["two 0x0A", `{"a":1}\n{"entry_hash":"${H}"}\n`, "EXTRA_NEWLINE"],
    ["no suffix", '{"a":1}\n', "MISSING_SUFFIX"],
    ["uppercase hex", `{"a":1,"entry_hash":"${"A".repeat(64)}"}\n`, "MISSING_SUFFIX"],
    ["suffix not at the end", `{"a":1,"entry_hash":"${H}"} \n`, "MISSING_SUFFIX"],
    ["63 hex digits", `{"a":1,"entry_hash":"${"a".repeat(63)}"}\n`, "MISSING_SUFFIX"],
  ])("%s -> %s", (_name, line, code) => {
    const r = splitLine(b(line));
    expect(r.ok ? "OK" : r.error.code).toBe(code);
  });
});

describe("entryHash", () => {
  it("is sha256(ascii(prev) + body), as Tier 1 _hash_bytes", () => {
    const body = b('{"seq_id":0}');
    const want = createHash("sha256").update(GENESIS, "ascii").update(body).digest("hex");
    expect(entryHash(sha, GENESIS, body)).toBe(want);
  });
  it("GENESIS is 64 ASCII zeros", () => {
    expect(GENESIS).toBe("0".repeat(64));
  });
});
