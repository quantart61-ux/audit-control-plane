// Background chain verifier (SPEC 5.3). Every INTERVAL_MS (default 10000) re-verifies every stream
// from its stored raw bytes and records HEALTHY / TAMPER_DETECTED; alerts go to stderr as JSON.
// --once: one pass, then exit 0 if every stream is HEALTHY, 3 if any tamper was found.
import { verifyAllStreams, type StreamCheck } from "@acp/application";
import { migrate, PgAuditRepository } from "@acp/api/db";
import { logAlerts, nodeSha256, requireEnv, systemClock } from "@acp/api/runtime";
import pg from "pg";

const pool = new pg.Pool({ connectionString: requireEnv("DATABASE_URL"), max: 2 });
await migrate(pool);
const deps = { repo: new PgAuditRepository(pool), alerts: logAlerts, sha: nodeSha256, clock: systemClock };

function log(c: StreamCheck): void {
  const r = c.report;
  const line = r === null ? { stream: c.streamId, status: "GONE" }
    : r.status === "HEALTHY" ? { stream: c.streamId, status: r.status, entries: r.entries }
    : { stream: c.streamId, status: r.status, seqId: r.seqId?.toString() ?? null, code: r.domainCode, detail: r.detail };
  process.stdout.write(JSON.stringify({ at: systemClock.now(), ...line }) + "\n");
}

async function pass(): Promise<boolean> {
  const checks = await verifyAllStreams(deps);
  checks.forEach(log);
  return checks.every((c) => c.report === null || c.report.status === "HEALTHY");
}

if (process.argv.includes("--once")) {
  const healthy = await pass();
  await pool.end();
  process.exit(healthy ? 0 : 3);
}
const every = Number(process.env["INTERVAL_MS"] ?? 10000);
let stop = false;
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => { stop = true; });
while (!stop) {
  await pass().catch((e: unknown) => process.stderr.write(JSON.stringify({ level: "error", error: String(e) }) + "\n"));
  await new Promise((r) => setTimeout(r, every));
}
await pool.end();
