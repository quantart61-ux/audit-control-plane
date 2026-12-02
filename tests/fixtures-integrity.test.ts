// The fixtures are a byte-exact copy of Tier 1 (paranoid-audit-infra, see fixtures/audit_v2.SOURCE).
// Any edit, addition or removal must turn this red: Tier 2 is verified against Tier 1's bytes.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = join(import.meta.dirname, "..", "fixtures", "audit_v2");
const SUMS = join(import.meta.dirname, "..", "fixtures", "audit_v2.SHA256SUMS");

function expected(): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of readFileSync(SUMS, "utf8").split("\n")) {
    if (line === "") continue;
    const m = /^([0-9a-f]{64}) [ *](\S+)$/.exec(line);
    if (m === null || m[1] === undefined || m[2] === undefined) throw new Error(`bad SHA256SUMS line: ${line}`);
    map.set(m[2], m[1]);
  }
  return map;
}

describe("fixtures/audit_v2 is Tier 1's copy, byte for byte", () => {
  const want = expected();
  const files = readdirSync(DIR).sort();

  it("has exactly the 13 golden .jsonl files and manifest.json", () => {
    expect(files.filter((f) => f.endsWith(".jsonl"))).toHaveLength(13);
    expect(files).toContain("manifest.json");
    expect(files).toEqual([...want.keys()].sort());
  });

  it.each(files)("%s matches its recorded sha256", (f) => {
    const got = createHash("sha256").update(readFileSync(join(DIR, f))).digest("hex");
    expect(got).toBe(want.get(f));
  });

  it("every .jsonl is listed in manifest.json", () => {
    const manifest = JSON.parse(readFileSync(join(DIR, "manifest.json"), "utf8")) as { files: Record<string, unknown> };
    expect(Object.keys(manifest.files).sort()).toEqual(files.filter((f) => f.endsWith(".jsonl")));
  });
});
