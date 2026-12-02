import { readFileSync } from "node:fs";
import type { Pool } from "pg";

const SQL = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");

/** Apply schema.sql in one transaction (idempotent: IF NOT EXISTS / ON CONFLICT). */
export async function migrate(pool: Pool): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(424242)");
    await c.query(SQL);
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
