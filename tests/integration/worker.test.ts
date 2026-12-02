// The real worker process (`node apps/worker/src/worker.ts --once`) on PostgreSQL: exit 0 and
// HEALTHY lines on a clean database; after one byte of raw_line is changed with SQL, exit 3, a
// TAMPER_DETECTED line for that stream and seq, and the status stored in audit_streams.
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import { promisify } from "node:util";
import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { migrate, PgAuditRepository } from "@acp/api/db";
import { ingestAuditBatch } from "@acp/application";

const run = promisify(execFile);
const ADMIN = process.env["DATABASE_URL"];
if (!ADMIN) throw new Error("DATABASE_URL is required for integration tests (they are never skipped)");
const DB = `acp_wk_${randomBytes(4).toString("hex")}`;
const url = (() => { const u = new URL(ADMIN); u.pathname = `/${DB}`; return u.toString(); })();
let admin: pg.Client, pool: pg.Pool;
const sha = (cs: readonly Uint8Array[]) => { const h = createHash("sha256"); for (const c of cs) h.update(c); return h.digest("hex"); };
const WORKER = join(import.meta.dirname, "..", "..", "apps", "worker", "src", "worker.ts");

async function worker(): Promise<{ code: number; out: { stream: string; status: string; seqId?: string; code?: string }[] }> {
  try {
    const r = await run("node", [WORKER, "--once"], { env: { ...process.env, DATABASE_URL: url } });
    return { code: 0, out: r.stdout.trim().split("\n").map((l) => JSON.parse(l)) };
  } catch (e) {
    const x = e as { code: number; stdout: string };
    return { code: x.code, out: x.stdout.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) };
  }
}

beforeAll(async () => {
  admin = new pg.Client({ connectionString: ADMIN }); await admin.connect();
  await admin.query(`CREATE DATABASE ${DB}`);
  pool = new pg.Pool({ connectionString: url }); await migrate(pool);
  const repo = new PgAuditRepository(pool), alerts = { publish: async () => undefined };
  let prev = "0".repeat(64), log = "";
  for (let i = 0; i < 4; i++) {
    const body = `{"event":{"kind":"RUN","state":"NORMAL"},"monotonic_ns":${i},"prev_hash":"${prev}","seq_id":${i},"v":2}`;
    prev = createHash("sha256").update(prev, "ascii").update(body).digest("hex");
    log += `${body.slice(0, -1)},"entry_hash":"${prev}"}\n`;
  }
  for (const id of ["w1", "w2"]) await ingestAuditBatch({ repo, alerts, sha }, { streamId: id, payload: new Uint8Array(Buffer.from(log)) });
});
afterAll(async () => { await pool?.end(); await admin?.query(`DROP DATABASE IF EXISTS ${DB}`); await admin?.end(); });

it("clean database: exit 0, every stream HEALTHY and recorded", async () => {
  const r = await worker();
  expect(r.code).toBe(0);
  expect(r.out.map((l) => [l.stream, l.status])).toEqual([["w1", "HEALTHY"], ["w2", "HEALTHY"]]);
  expect((await pool.query("SELECT count(*) n FROM audit_streams WHERE integrity_status='HEALTHY' AND last_verified_at IS NOT NULL")).rows[0].n).toBe("2");
});

it("one byte changed in raw_line: exit 3 and TAMPER_DETECTED for that stream and seq", async () => {
  await pool.query("UPDATE audit_entries SET raw_line = set_byte(raw_line, 30, get_byte(raw_line, 30) # 1) WHERE stream_id='w2' AND seq_id=3");
  const r = await worker();
  expect(r.code).toBe(3);
  expect(r.out).toMatchObject([{ stream: "w1", status: "HEALTHY" }, { stream: "w2", status: "TAMPER_DETECTED", seqId: "3", code: "HASH_MISMATCH" }]);
  expect((await pool.query("SELECT integrity_status s FROM audit_streams WHERE stream_id='w2'")).rows[0].s).toBe("TAMPER_DETECTED");
});
