// Phase 2 hard gate: Tier 2 must agree with Tier 1 on all 13 golden fixtures, asserting for each
// one ACCEPT/REJECT, the failing line, and the exact DomainError code (owner decision 5).
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NonFinite, verifyChain, type Sha256HexFn } from "../../packages/domain/src/index.ts";

const DIR = join(import.meta.dirname, "..", "..", "fixtures", "audit_v2");
const sha: Sha256HexFn = (cs) => { const h = createHash("sha256"); for (const c of cs) h.update(c); return h.digest("hex"); };
type Manifest = { files: Record<string, { expect: string; line?: number; check?: { field: string; line: number; value_str: string } }> };
type Codes = Record<string, { expect: string; line?: number; code?: string }>;
const manifest = JSON.parse(readFileSync(join(DIR, "manifest.json"), "utf8")) as Manifest;
const codes = JSON.parse(readFileSync(join(DIR, "..", "audit_v2.expected_codes.json"), "utf8")) as Codes;
const fixtures = readdirSync(DIR).filter((f) => f.endsWith(".jsonl")).sort();
const run = (f: string) => verifyChain(new Uint8Array(readFileSync(join(DIR, f))), sha);

describe("expected codes file", () => {
  it("covers every fixture, and agrees with Tier 1's manifest on expect and line", () => {
    expect(fixtures).toHaveLength(13);
    expect(Object.keys(codes).filter((k) => !k.startsWith("_")).sort()).toEqual(fixtures);
    for (const f of fixtures) {
      const m = manifest.files[f], c = codes[f];
      expect([c?.expect, c?.line], f).toEqual([m?.expect, m?.line]);
      if (c?.expect === "REJECT") expect(c.code, f).toMatch(/^[A-Z0-9_]+$/);
    }
  });
});

describe("13/13 golden fixtures", () => {
  it.each(fixtures)("%s", (f) => {
    const want = codes[f];
    const r = run(f);
    if (want?.expect === "ACCEPT") {
      expect(r.ok ? "ACCEPT" : `${r.error.code} at line ${r.error.line}`).toBe("ACCEPT");
    } else {
      expect(r.ok ? "ACCEPT" : { code: r.error.code, line: r.error.line }).toEqual({ code: want?.code, line: want?.line });
    }
  });

  it("monotonic_above_2p53: the value is kept exact (manifest check)", () => {
    const chk = manifest.files["monotonic_above_2p53.jsonl"]?.check;
    const r = run("monotonic_above_2p53.jsonl");
    expect(r.ok).toBe(true);
    if (r.ok && chk) expect(String(r.value.entries[chk.line - 1]?.record.get(chk.field))).toBe(chk.value_str);
  });

  it("nan_vs_string: float NaN and the string \"NaN\" stay different", () => {
    const r = run("nan_vs_string.jsonl");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const vals = r.value.entries.flatMap((e) => [...(e.record.get("event") as Map<string, unknown>).values()]);
    expect(vals.some((v) => v instanceof NonFinite && v.kind === "NaN")).toBe(true);
    expect(vals).toContain("NaN");
  });
});
