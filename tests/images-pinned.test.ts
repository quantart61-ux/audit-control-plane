// Every base image in the Dockerfiles and docker-compose.yml is pinned by digest, so a rebuild
// cannot silently pick up a different image. (The digests were read from CI pull logs.)
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");
const refs = (file: string, re: RegExp) =>
  readFileSync(join(ROOT, file), "utf8").split("\n").map((l) => re.exec(l)?.[1]).filter((x): x is string => x !== undefined);

describe("images pinned by digest", () => {
  it.each([
    ["Dockerfile", /^FROM\s+(\S+)/],
    ["Dockerfile.web", /^FROM\s+(\S+)/],
    ["docker-compose.yml", /^\s+image:\s+(\S+)/],
    [".github/workflows/ci.yml", /^\s+image:\s+(\S+)/],
  ] as const)("%s", (file, re) => {
    const found = refs(file, re);
    expect(found.length, file).toBeGreaterThan(0);
    for (const r of found) expect(r, `${file}: ${r}`).toMatch(/^[a-z0-9./-]+:[\w.-]+@sha256:[0-9a-f]{64}$/);
  });
});
