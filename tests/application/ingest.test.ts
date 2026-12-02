import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { ingestAuditBatch } from "../../packages/application/src/index.ts";
import { MemoryAlerts, MemoryRepo } from "./memory-repo.ts";

const sha = (cs: readonly Uint8Array[]) => { const h = createHash("sha256"); for (const c of cs) h.update(c); return h.digest("hex"); };
const hex = (prev: string, body: string) => createHash("sha256").update(prev, "ascii").update(body).digest("hex");
const FIX = join(import.meta.dirname, "..", "..", "fixtures", "audit_v2");

/** A Tier-1-shaped log of n records; returns its lines (each with its 0x0A). */
function lines(events: string[]): string[] {
  let prev = "0".repeat(64);
  return events.map((ev, i) => {
    const body = `{"event":${ev},"monotonic_ns":${1000 + i},"prev_hash":"${prev}","seq_id":${i},"v":2,"wall_utc":"2026-01-01T00:00:0${i % 10}+00:00"}`;
    prev = hex(prev, body);
    return `${body.slice(0, -1)},"entry_hash":"${prev}"}\n`;
  });
}
const bytes = (ls: string[]) => new Uint8Array(Buffer.from(ls.join("")));
const RUN = (s: string) => `{"kind":"RUN","state":"${s}"}`;

let repo: MemoryRepo, alerts: MemoryAlerts;
const ingest = (payload: Uint8Array, streamId = "s1", parentStreamId?: string) =>
  ingestAuditBatch({ repo, alerts, sha }, { streamId, payload, ...(parentStreamId ? { parentStreamId } : {}) });
beforeEach(() => { repo = new MemoryRepo(); alerts = new MemoryAlerts(); });

describe("IngestAuditBatch", () => {
  const L = lines([RUN("NORMAL"), RUN("NORMAL"), `{"kind":"NON_FINITE","from":"NORMAL","to":"TRIPPED"}`, RUN("TRIPPED")]);

  it("stores a new stream from genesis, with raw bytes and indexed fields", async () => {
    const r = await ingest(bytes(L.slice(0, 2)));
    expect(r).toMatchObject({ ok: true, value: { ingested: 2, skipped: 0, headSeqId: 1n, breakerState: "NORMAL" } });
    const s = repo.streams.get("s1")!;
    expect(Buffer.from(s.entries[1]!.raw).toString()).toBe(L[1]);
    expect(s.entries[1]).toMatchObject({ seqId: 1n, monotonicNs: 1001n, eventKind: "RUN", wallUtc: "2026-01-01T00:00:01+00:00" });
  });

  it("continues from the stored head and follows the breaker (owner decision 4)", async () => {
    await ingest(bytes(L.slice(0, 2)));
    const r = await ingest(bytes(L.slice(2)));
    expect(r).toMatchObject({ ok: true, value: { ingested: 2, skipped: 0, headSeqId: 3n, breakerState: "TRIPPED", trippedSeqId: 2n } });
  });

  it("an exact retry is skipped (idempotent), overlap + new lines works", async () => {
    await ingest(bytes(L.slice(0, 3)));
    expect(await ingest(bytes(L.slice(0, 3)))).toMatchObject({ ok: true, value: { ingested: 0, skipped: 3, headSeqId: 2n } });
    expect(await ingest(bytes(L.slice(1)))).toMatchObject({ ok: true, value: { ingested: 1, skipped: 2, headSeqId: 3n } });
    expect(alerts.alerts).toEqual([]);
  });

  it("an overlapping line with different bytes -> CONFLICT_TAMPER, alert, nothing stored", async () => {
    await ingest(bytes(L.slice(0, 2)));
    const forged = lines([RUN("NORMAL"), RUN("DEGRADED")]);
    const r = await ingest(bytes([forged[1]!, L[2]!]).subarray(0), "s1");
    expect(r).toMatchObject({ ok: false, error: { code: "CONFLICT_TAMPER", seqId: 1n } });
    expect(alerts.alerts).toHaveLength(1);
    expect(repo.streams.get("s1")!.entries).toHaveLength(2);
  });

  it("verification errors -> VERIFY_FAILED with the domain code and the line IN THE BATCH; nothing stored", async () => {
    await ingest(bytes(L.slice(0, 2)));
    const bad = L[3]!.replace('"seq_id":3', '"seq_id":9');
    expect(await ingest(bytes([L[2]!, bad]))).toMatchObject({ ok: false, error: { code: "VERIFY_FAILED", domainCode: "HASH_MISMATCH", line: 2 } });
    expect(await ingest(bytes([L[3]!]))).toMatchObject({ ok: false, error: { code: "VERIFY_FAILED", domainCode: "HASH_MISMATCH", line: 1 } });
    expect(repo.streams.get("s1")!.entries).toHaveLength(2);
  });

  it("a gap after the head is refused (seq_id must continue)", async () => {
    await ingest(bytes(L.slice(0, 1)));
    const r = await ingest(bytes(L.slice(2)));
    expect(r.ok).toBe(false);
    expect(repo.streams.get("s1")!.head.headSeqId).toBe(0n);
  });

  it("the stored breaker state carries over: a RUN at NORMAL after a stored TRIPPED head is refused", async () => {
    await ingest(bytes(L.slice(0, 4)));
    const unlock = lines([RUN("NORMAL"), RUN("NORMAL"), `{"kind":"NON_FINITE","from":"NORMAL","to":"TRIPPED"}`, RUN("TRIPPED"), RUN("NORMAL")]);
    expect(await ingest(bytes(unlock.slice(4)))).toMatchObject({ ok: false, error: { domainCode: "INVALID_BREAKER_TRANSITION", line: 1 } });
  });

  it("trippedSeqId is kept across batches while the stream stays TRIPPED", async () => {
    await ingest(bytes(L.slice(0, 3)));
    expect(await ingest(bytes(L.slice(3)))).toMatchObject({ ok: true, value: { breakerState: "TRIPPED", trippedSeqId: 2n } });
  });

  it("line numbers count from the start of the batch, overlap included", async () => {
    await ingest(bytes(L.slice(0, 2)));
    const bad = L[3]!.replace('"seq_id":3', '"seq_id":9');
    expect(await ingest(bytes([L[1]!, L[2]!, bad]))).toMatchObject({ ok: false, error: { domainCode: "HASH_MISMATCH", line: 3 } });
  });

  it("an illegal breaker step is refused (INVALID_BREAKER_TRANSITION)", async () => {
    const r = await ingest(bytes(lines([`{"kind":"OK","from":"TRIPPED","to":"NORMAL"}`])));
    expect(r).toMatchObject({ ok: false, error: { code: "VERIFY_FAILED", domainCode: "INVALID_BREAKER_TRANSITION", line: 1 } });
    expect(repo.streams.has("s1")).toBe(false);
  });

  it("MONOTONIC_RESET is returned as a warning, the batch is stored", async () => {
    const ls = lines([RUN("NORMAL"), RUN("NORMAL")]);
    const reset = (() => { let prev = "0".repeat(64); return [5000, 10].map((m, i) => {
      const body = `{"event":${RUN("NORMAL")},"monotonic_ns":${m},"prev_hash":"${prev}","seq_id":${i},"v":2}`;
      prev = hex(prev, body); return `${body.slice(0, -1)},"entry_hash":"${prev}"}\n`; }); })();
    expect(ls).toHaveLength(2);
    expect(await ingest(bytes(reset))).toMatchObject({ ok: true, value: { ingested: 2, warnings: [{ code: "MONOTONIC_RESET", line: 2 }] } });
  });

  it("a new stream records its parent (owner decision 3: REBASELINE starts a new stream)", async () => {
    await ingest(bytes(lines([`{"kind":"REBASELINE","by":"o"}`])), "s2", "s1");
    expect(repo.streams.get("s2")!.head).toMatchObject({ parentStreamId: "s1", breakerState: "TRIPPED" });
  });

  it("Tier 1 golden fixtures: the accepted ones ingest, the rejected ones fail with the fixture's code", async () => {
    const codes = JSON.parse(readFileSync(join(FIX, "..", "audit_v2.expected_codes.json"), "utf8")) as Record<string, { expect: string; code?: string; line?: number }>;
    for (const [f, want] of Object.entries(codes)) {
      if (f.startsWith("_")) continue;
      const r = await ingest(new Uint8Array(readFileSync(join(FIX, f))), f);
      if (want.expect === "ACCEPT") expect(r.ok, f).toBe(true);
      else expect(r, f).toMatchObject({ ok: false, error: { domainCode: want.code, line: want.line } });
    }
  });
});
