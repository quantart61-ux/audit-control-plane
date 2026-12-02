// VerifyChainIntegrity reads a stream page by page: memory is bounded by the page size, not by the
// stream length. The chain, the indexed columns and the breaker are carried across page boundaries.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ingestAuditBatch, verifyChainIntegrity, type AuditTx } from "../../packages/application/src/index.ts";
import { MemoryAlerts, MemoryRepo } from "./memory-repo.ts";

const sha = (cs: readonly Uint8Array[]) => { const h = createHash("sha256"); for (const c of cs) h.update(c); return h.digest("hex"); };
function log(n: number, tripAt: number): Uint8Array {
  let prev = "0".repeat(64), out = "";
  for (let i = 0; i < n; i++) {
    const ev = i === tripAt ? '{"kind":"NON_FINITE","from":"NORMAL","to":"TRIPPED"}' : `{"kind":"RUN","state":"${i > tripAt ? "TRIPPED" : "NORMAL"}"}`;
    const body = `{"event":${ev},"monotonic_ns":${i},"prev_hash":"${prev}","seq_id":${i},"v":2}`;
    prev = createHash("sha256").update(prev, "ascii").update(body).digest("hex");
    out += `${body.slice(0, -1)},"entry_hash":"${prev}"}\n`;
  }
  return new Uint8Array(Buffer.from(out));
}

/** Wraps MemoryRepo: records every entries() range and fails if one asks for more than `max` rows. */
class BoundedRepo extends MemoryRepo {
  ranges: [bigint, bigint][] = [];
  readonly max: number;
  constructor(max: number) { super(); this.max = max; }
  override async withStream<T>(id: string, fn: (tx: AuditTx) => Promise<{ commit: boolean; value: T }>): Promise<T> {
    return super.withStream(id, (tx) => fn({ ...tx, entries: async (a, b) => {
      this.ranges.push([a, b]);
      if (b - a + 1n > BigInt(this.max)) throw new Error(`asked for ${b - a + 1n} rows`);
      return tx.entries(a, b);
    } }));
  }
}

describe("paged VerifyChainIntegrity", () => {
  const setup = async (n: number, tripAt: number, page: number) => {
    const repo = new BoundedRepo(page), alerts = new MemoryAlerts();
    await ingestAuditBatch({ repo, alerts, sha }, { streamId: "big", payload: log(n, tripAt) });
    repo.ranges = [];
    const verify = () => verifyChainIntegrity({ repo, alerts, sha, clock: { now: () => "t" }, pageSize: page }, { streamId: "big" });
    return { repo, verify };
  };

  it("2500 rows, pages of 1000: HEALTHY, read in 3 ranges, breaker carried across pages", async () => {
    const { repo, verify } = await setup(2500, 1500, 1000);
    expect(await verify()).toMatchObject({ ok: true, value: { status: "HEALTHY", entries: 2500 } });
    expect(repo.ranges).toEqual([[0n, 999n], [1000n, 1999n], [2000n, 2999n]]);
  });

  it("a byte flipped on the 3rd page is found at its exact seq", async () => {
    const { repo, verify } = await setup(2500, 1500, 1000);
    const rows = repo.streams.get("big")!.entries;
    const raw = new Uint8Array(rows[2345]!.raw); raw[9] = raw[9]! ^ 1;
    rows[2345] = { ...rows[2345]!, raw };
    expect(await verify()).toMatchObject({ ok: true, value: { status: "TAMPER_DETECTED", seqId: 2345n, domainCode: "HASH_MISMATCH" } });
  });

  it("a row missing at a page boundary is found", async () => {
    const { repo, verify } = await setup(2500, 1500, 1000);
    repo.streams.get("big")!.entries.splice(1000, 1);
    expect(await verify()).toMatchObject({ ok: true, value: { status: "TAMPER_DETECTED", seqId: 1000n } });
  });

  it("an illegal breaker step on a later page is found (state carried, not reset)", async () => {
    const { repo, verify } = await setup(30, 5, 10);
    const rows = repo.streams.get("big")!.entries;
    // replace the stream with one whose page 3 claims NORMAL after the trip, chain recomputed
    let prev = "0".repeat(64);
    rows.forEach((r, i) => {
      const ev = i === 5 ? '{"kind":"NON_FINITE","from":"NORMAL","to":"TRIPPED"}' : `{"kind":"RUN","state":"${i > 5 && i !== 25 ? "TRIPPED" : "NORMAL"}"}`;
      const body = `{"event":${ev},"monotonic_ns":${i},"prev_hash":"${prev}","seq_id":${i},"v":2}`;
      const h = createHash("sha256").update(prev, "ascii").update(body).digest("hex");
      rows[i] = { ...r, raw: new Uint8Array(Buffer.from(`${body.slice(0, -1)},"entry_hash":"${h}"}\n`)), prevHash: prev, entryHash: h };
      prev = h;
    });
    const s = repo.streams.get("big")!; s.head = { ...s.head, headHash: prev };
    expect(await verify()).toMatchObject({ ok: true, value: { status: "TAMPER_DETECTED", seqId: 25n, domainCode: "INVALID_BREAKER_TRANSITION" } });
  });
});
