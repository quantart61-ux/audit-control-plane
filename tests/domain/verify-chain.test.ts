import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GENESIS, verifyChain, type Sha256HexFn } from "../../packages/domain/src/index.ts";

const sha: Sha256HexFn = (cs) => { const h = createHash("sha256"); for (const c of cs) h.update(c); return h.digest("hex"); };
const hex = (prev: string, body: string) => createHash("sha256").update(prev, "ascii").update(body).digest("hex");

/** Build a chain; each spec overrides fields of {monotonic_ns, prev_hash, seq_id, v}. */
function chain(specs: Record<string, string>[], start = GENESIS, seq0 = 0) {
  let prev = start, out = "";
  specs.forEach((s, i) => {
    const f = { monotonic_ns: String(1000 + i), prev_hash: JSON.stringify(prev), seq_id: String(seq0 + i), v: "2", ...s };
    const body = `{"event":{"k":${i}},"monotonic_ns":${f.monotonic_ns},"prev_hash":${f.prev_hash},"seq_id":${f.seq_id},"v":${f.v}}`;
    const h = hex(prev, body);
    out += `${body.slice(0, -1)},"entry_hash":"${h}"}\n`;
    prev = h;
  });
  return { bytes: new Uint8Array(Buffer.from(out)), head: prev };
}
const res = (c: { bytes: Uint8Array }, ...a: unknown[]) => {
  const r = verifyChain(c.bytes, sha, ...(a as []));
  return r.ok ? { ok: r.value.entries.length, warnings: r.value.warnings.map((w) => `${w.code}@${w.line}`) } : { code: r.error.code, line: r.error.line };
};

describe("verifyChain", () => {
  it("empty stream: 0 entries, head is genesis", () => {
    const r = verifyChain(new Uint8Array(), sha);
    expect(r.ok && [r.value.entries.length, r.value.headSeqId, r.value.headHash]).toEqual([0, -1n, GENESIS]);
  });
  it("valid chain of 3", () => expect(res(chain([{}, {}, {}]))).toEqual({ ok: 3, warnings: [] }));
  it("seq_id gap -> SEQ_MISMATCH at that line", () => expect(res(chain([{}, { seq_id: "5" }]))).toEqual({ code: "SEQ_MISMATCH", line: 2 }));
  it("seq_id as a float -> SEQ_MISMATCH", () => expect(res(chain([{ seq_id: "0.0" }]))).toEqual({ code: "SEQ_MISMATCH", line: 1 }));
  it("prev_hash field differs from the chain -> PREV_HASH_MISMATCH", () =>
    expect(res(chain([{}, { prev_hash: JSON.stringify("f".repeat(64)) }]))).toEqual({ code: "PREV_HASH_MISMATCH", line: 2 }));
  it.each([["3"], ["true"], ['"2"'], ["2.0"]])("v = %s -> UNSUPPORTED_VERSION", (v) =>
    expect(res(chain([{ v }]))).toEqual({ code: "UNSUPPORTED_VERSION", line: 1 }));
  it("monotonic_ns going down is a warning, not an error (owner decision 1)", () =>
    expect(res(chain([{ monotonic_ns: "5000" }, { monotonic_ns: "10" }, { monotonic_ns: "20" }]))).toEqual({ ok: 3, warnings: ["MONOTONIC_RESET@2"] }));
  it("monotonic_ns must be an integer", () =>
    expect(res(chain([{ monotonic_ns: "1.5" }]))).toEqual({ code: "MONOTONIC_NOT_INT", line: 1 }));
  it("expectHead mismatch -> HEAD_MISMATCH (line 0)", () =>
    expect(res(chain([{}]), undefined, "a".repeat(64))).toEqual({ code: "HEAD_MISMATCH", line: 0 }));
  it("continues from a stored head (ingest of a later batch)", () => {
    const first = chain([{}, {}]);
    const next = chain([{ monotonic_ns: "2000" }], first.head, 2);
    expect(res(next, { prevHash: first.head, nextSeqId: 2n, lastMonotonicNs: 1001n })).toEqual({ ok: 1, warnings: [] });
    expect(res(next)).toEqual({ code: "HASH_MISMATCH", line: 1 });
  });
  it("hash is checked BEFORE the body is parsed (Tier 1 order)", () => {
    const bad = `{"a":1e999,"entry_hash":"${"0".repeat(64)}"}\n`;
    expect(res({ bytes: new Uint8Array(Buffer.from(bad)) })).toEqual({ code: "HASH_MISMATCH", line: 1 });
  });
  it("entries keep the exact raw line bytes", () => {
    const c = chain([{}]);
    const r = verifyChain(c.bytes, sha);
    expect(r.ok && Buffer.from(r.value.entries[0]!.raw).equals(Buffer.from(c.bytes))).toBe(true);
  });
});
