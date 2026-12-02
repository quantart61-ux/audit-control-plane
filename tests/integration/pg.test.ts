// The application use cases on a REAL PostgreSQL 16 (SPEC Phase 3): batch ingest, idempotent retry,
// byte-conflict rejection, all-or-nothing, concurrent ingests, tamper detection by editing one byte
// of raw_line with SQL, and approval ledger isolation.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate, PgAuditRepository } from "@acp/api/db";
import { ingestAuditBatch, recordRecoveryApproval, verifyChainIntegrity, type Alert } from "@acp/application";

const ADMIN = process.env["DATABASE_URL"];
if (!ADMIN) throw new Error("DATABASE_URL is required for integration tests (they are never skipped)");
const DB = `acp_it_${randomBytes(4).toString("hex")}`;
let admin: pg.Client, pool: pg.Pool, repo: PgAuditRepository;
const alerts: Alert[] = [];
const bus = { publish: async (a: Alert) => { alerts.push(a); } };
const sha = (cs: readonly Uint8Array[]) => { const h = createHash("sha256"); for (const c of cs) h.update(c); return h.digest("hex"); };
const hex = (prev: string, body: string) => createHash("sha256").update(prev, "ascii").update(body).digest("hex");
const clock = { now: () => new Date().toISOString() };
let n = 0;
const ids = { newId: () => `ap-${++n}` };

function lines(events: string[]): string[] {
  let prev = "0".repeat(64);
  return events.map((ev, i) => {
    const body = `{"event":${ev},"monotonic_ns":${9007199254740993n + BigInt(i)},"prev_hash":"${prev}","seq_id":${i},"v":2,"wall_utc":"2026-01-01T00:00:00.123456+00:00"}`;
    prev = hex(prev, body);
    return `${body.slice(0, -1)},"entry_hash":"${prev}"}\n`;
  });
}
const bytes = (ls: string[]) => new Uint8Array(Buffer.from(ls.join("")));
const RUN = (s: string) => `{"kind":"RUN","state":"${s}"}`;
const L = lines([RUN("NORMAL"), RUN("NORMAL"), `{"kind":"NON_FINITE","from":"NORMAL","to":"TRIPPED"}`, RUN("TRIPPED"), RUN("TRIPPED")]);
const ingest = (ls: string[] | Uint8Array, streamId: string, parentStreamId?: string) =>
  ingestAuditBatch({ repo, alerts: bus, sha }, { streamId, payload: Array.isArray(ls) ? bytes(ls) : ls, ...(parentStreamId ? { parentStreamId } : {}) });
const count = async (sql: string, p: unknown[] = []) => Number((await pool.query(sql, p)).rows[0].n);

beforeAll(async () => {
  admin = new pg.Client({ connectionString: ADMIN }); await admin.connect();
  await admin.query(`CREATE DATABASE ${DB}`);
  const u = new URL(ADMIN); u.pathname = `/${DB}`;
  pool = new pg.Pool({ connectionString: u.toString(), max: 8 });
  await migrate(pool); await migrate(pool);                 // idempotent
  repo = new PgAuditRepository(pool);
});
afterAll(async () => { await pool?.end(); await admin?.query(`DROP DATABASE IF EXISTS ${DB}`); await admin?.end(); });

describe("PostgreSQL", () => {
  it("stores the exact raw bytes and exact 64-bit values (2^53+1)", async () => {
    expect(await ingest(L.slice(0, 2), "exact")).toMatchObject({ ok: true, value: { ingested: 2 } });
    const r = await pool.query("SELECT raw_line, monotonic_ns::text AS m, wall_utc FROM audit_entries WHERE stream_id='exact' ORDER BY seq_id");
    expect(Buffer.from(r.rows[1].raw_line).toString()).toBe(L[1]);
    expect(r.rows.map((x: { m: string }) => x.m)).toEqual(["9007199254740993", "9007199254740994"]);
    expect(r.rows[0].wall_utc).toBe("2026-01-01T00:00:00.123456+00:00");
  });

  it("idempotent retry and overlap; a byte conflict is rejected with nothing written", async () => {
    await ingest(L.slice(0, 3), "retry");
    expect(await ingest(L.slice(0, 3), "retry")).toMatchObject({ ok: true, value: { ingested: 0, skipped: 3 } });
    expect(await ingest(L.slice(1, 5), "retry")).toMatchObject({ ok: true, value: { ingested: 2, skipped: 2, breakerState: "TRIPPED" } });
    const forged = L[4]!.replace('"TRIPPED"', '"TRIPPEX"');
    expect(await ingest([L[3]!, forged], "retry")).toMatchObject({ ok: false, error: { code: "CONFLICT_TAMPER", seqId: 4n } });
    expect(await count("SELECT count(*) n FROM audit_entries WHERE stream_id='retry'")).toBe(5);
  });

  it("a failed batch leaves no rows and no stream (ROLLBACK)", async () => {
    const bad = L[1]!.replace('"seq_id":1', '"seq_id":7');
    expect((await ingest([L[0]!, bad], "rollback")).ok).toBe(false);
    expect(await count("SELECT count(*) n FROM audit_streams WHERE stream_id='rollback'")).toBe(0);
    expect(await count("SELECT count(*) n FROM audit_entries WHERE stream_id='rollback'")).toBe(0);
  });

  it("adapter: writes inside withStream are discarded when the callback returns commit: false", async () => {
    await repo.withStream("discard", async (tx) => {
      await tx.append([], { streamId: "discard", parentStreamId: null, headSeqId: -1n, headHash: "0".repeat(64), lastMonotonicNs: null,
        breakerState: "NORMAL", trippedSeqId: null, integrity: "UNCHECKED", lastVerifiedAt: null });
      expect(await tx.head()).not.toBeNull();                 // visible inside the transaction
      return { commit: false, value: null };
    });
    expect(await count("SELECT count(*) n FROM audit_streams WHERE stream_id='discard'")).toBe(0);
  });

  it("10 concurrent ingests of the same batch: stored once, every call succeeds", async () => {
    const rs = await Promise.all(Array.from({ length: 10 }, () => ingest(L, "race")));
    expect(rs.every((r) => r.ok)).toBe(true);
    expect(rs.reduce((s, r) => s + (r.ok ? r.value.ingested : 0), 0)).toBe(5);
    expect(await count("SELECT count(*) n FROM audit_entries WHERE stream_id='race'")).toBe(5);
  });

  it("worker check: HEALTHY, then one byte of raw_line changed with SQL -> TAMPER_DETECTED, then restored", async () => {
    await ingest(L, "tamper");
    const v = (id = "tamper") => verifyChainIntegrity({ repo, alerts: bus, sha, clock }, { streamId: id });
    expect(await v()).toMatchObject({ ok: true, value: { status: "HEALTHY", entries: 5 } });
    await pool.query("UPDATE audit_entries SET raw_line = set_byte(raw_line, 20, get_byte(raw_line, 20) # 1) WHERE stream_id='tamper' AND seq_id=2");
    expect(await v()).toMatchObject({ ok: true, value: { status: "TAMPER_DETECTED", seqId: 2n, domainCode: "HASH_MISMATCH" } });
    expect((await pool.query("SELECT integrity_status s FROM audit_streams WHERE stream_id='tamper'")).rows[0].s).toBe("TAMPER_DETECTED");
    expect(alerts.some((a) => a.kind === "TAMPER_DETECTED" && a.streamId === "tamper")).toBe(true);
    await pool.query("UPDATE audit_entries SET raw_line = set_byte(raw_line, 20, get_byte(raw_line, 20) # 1) WHERE stream_id='tamper' AND seq_id=2");
    expect(await v()).toMatchObject({ ok: true, value: { status: "HEALTHY" } });
    await pool.query("UPDATE audit_streams SET breaker_state='NORMAL' WHERE stream_id='tamper'");
    expect(await v()).toMatchObject({ ok: true, value: { status: "TAMPER_DETECTED", domainCode: "BREAKER_STATE_MISMATCH" } });
  });

  it("approval ledger: stored, breaker and log untouched", async () => {
    await ingest(L, "approve");
    const before = await pool.query("SELECT * FROM audit_streams WHERE stream_id='approve'");
    const r = await recordRecoveryApproval({ repo, clock, ids }, { streamId: "approve", operatorId: "alice", reason: "checked" });
    expect(r).toMatchObject({ ok: true, value: { approval: { trippedSeqId: 2n, operatorId: "alice" } } });
    expect((await pool.query("SELECT * FROM audit_streams WHERE stream_id='approve'")).rows).toEqual(before.rows);
    expect(await count("SELECT count(*) n FROM audit_entries WHERE stream_id='approve'")).toBe(5);
    expect(await count("SELECT count(*) n FROM recovery_approvals WHERE stream_id='approve'")).toBe(1);
  });

  it("REBASELINE: a new stream linked to its parent (owner decision 3)", async () => {
    await ingest(L.slice(0, 1), "parent");
    expect((await ingest(lines([`{"kind":"REBASELINE","by":"o"}`]), "child", "parent")).ok).toBe(true);
    expect((await pool.query("SELECT parent_stream_id p, breaker_state b FROM audit_streams WHERE stream_id='child'")).rows[0]).toEqual({ p: "parent", b: "TRIPPED" });
  });

  it("Tier 1 golden fixtures ingest or fail exactly as expected", async () => {
    const FIX = join(import.meta.dirname, "..", "..", "fixtures", "audit_v2");
    const codes = JSON.parse(readFileSync(join(FIX, "..", "audit_v2.expected_codes.json"), "utf8")) as Record<string, { expect: string; code?: string; line?: number }>;
    for (const [f, want] of Object.entries(codes)) {
      if (f.startsWith("_")) continue;
      const r = await ingest(new Uint8Array(readFileSync(join(FIX, f))), `fx-${f}`);
      if (want.expect === "ACCEPT") expect(r.ok, f).toBe(true);
      else expect(r, f).toMatchObject({ ok: false, error: { domainCode: want.code, line: want.line } });
    }
  });

  it("paged re-check of 2500 rows (pages of 1000); a byte flipped on the last page is found", async () => {
    let prev = "0".repeat(64), log = "";
    for (let i = 0; i < 2500; i++) {
      const body = `{"event":{"kind":"RUN","state":"NORMAL"},"monotonic_ns":${i},"prev_hash":"${prev}","seq_id":${i},"v":2}`;
      prev = hex(prev, body); log += `${body.slice(0, -1)},"entry_hash":"${prev}"}\n`;
    }
    expect(await ingest(new Uint8Array(Buffer.from(log)), "big")).toMatchObject({ ok: true, value: { ingested: 2500 } });
    const v = () => verifyChainIntegrity({ repo, alerts: bus, sha, clock, pageSize: 1000 }, { streamId: "big" });
    expect(await v()).toMatchObject({ ok: true, value: { status: "HEALTHY", entries: 2500 } });
    await pool.query("UPDATE audit_entries SET raw_line = set_byte(raw_line, 9, get_byte(raw_line, 9) # 1) WHERE stream_id='big' AND seq_id=2345");
    expect(await v()).toMatchObject({ ok: true, value: { status: "TAMPER_DETECTED", seqId: 2345n, domainCode: "HASH_MISMATCH" } });
  });

  it("schema.ts (Drizzle) and schema.sql describe the same columns", async () => {
    const { schema } = await import("@acp/api/db");
    const { getTableConfig } = await import("drizzle-orm/pg-core");
    for (const t of [schema.auditStreams, schema.auditEntries, schema.recoveryApprovals]) {
      const cfg = getTableConfig(t);
      const db = (await pool.query("SELECT column_name c FROM information_schema.columns WHERE table_name=$1 ORDER BY 1", [cfg.name])).rows.map((r: { c: string }) => r.c);
      expect(cfg.columns.map((c) => c.name).sort(), cfg.name).toEqual(db);
    }
  });
});
