// Entry point: DATABASE_URL (required), PORT (default 3000), HOST (default 0.0.0.0),
// MAX_BODY_BYTES (default 16 MiB).
import pg from "pg";
import { buildApp } from "./app.ts";
import { migrate, PgAuditRepository } from "./db/index.ts";
import { logAlerts, nodeSha256, requireEnv, systemClock, uuidIds } from "./runtime.ts";

const pool = new pg.Pool({ connectionString: requireEnv("DATABASE_URL"), max: 10 });
await migrate(pool);
const app = await buildApp({
  repo: new PgAuditRepository(pool), alerts: logAlerts, sha: nodeSha256, clock: systemClock, ids: uuidIds,
  ping: async () => (await pool.query("SELECT 1 AS ok")).rows[0]?.ok === 1,
  maxBodyBytes: Number(process.env["MAX_BODY_BYTES"] ?? 16 * 1024 * 1024),
});
await app.listen({ port: Number(process.env["PORT"] ?? 3000), host: process.env["HOST"] ?? "0.0.0.0" });
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => { void app.close().then(() => pool.end()); });
