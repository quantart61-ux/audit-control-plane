// PostgreSQL adapter for the application's AuditRepository. One transaction per withStream call;
// the stream is serialized with a transaction-scoped advisory lock (works before its row exists).
// COMMIT only when the use case asks for it; ROLLBACK otherwise and on any exception.
import type { AuditRepository, AuditTx, RecoveryApproval, StoredEntry, StreamHead } from "@acp/application";
import type { BreakerState } from "@acp/domain";
import { and, asc, eq, gte, lte } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import { auditEntries, auditStreams, recoveryApprovals } from "./schema.ts";

type Db = NodePgDatabase<Record<string, never>>;

const toHead = (r: typeof auditStreams.$inferSelect): StreamHead => ({
  streamId: r.streamId, parentStreamId: r.parentStreamId, headSeqId: r.headSeqId, headHash: r.headHash,
  lastMonotonicNs: r.lastMonotonicNs, breakerState: r.breakerState as BreakerState, trippedSeqId: r.trippedSeqId,
  integrity: r.integrityStatus as StreamHead["integrity"],
  lastVerifiedAt: r.lastVerifiedAt === null ? null : new Date(r.lastVerifiedAt).toISOString(),
});
const fromHead = (h: StreamHead): typeof auditStreams.$inferInsert => ({
  streamId: h.streamId, parentStreamId: h.parentStreamId, headSeqId: h.headSeqId, headHash: h.headHash,
  lastMonotonicNs: h.lastMonotonicNs, breakerState: h.breakerState, trippedSeqId: h.trippedSeqId,
  integrityStatus: h.integrity, lastVerifiedAt: h.lastVerifiedAt,
});
const toEntry = (r: typeof auditEntries.$inferSelect): StoredEntry => ({
  seqId: r.seqId, raw: r.rawLine, prevHash: r.prevHash, entryHash: r.entryHash, monotonicNs: r.monotonicNs,
  wallUtc: r.wallUtc, eventKind: r.eventKind,
});

export class PgAuditRepository implements AuditRepository {
  private readonly pool: Pool;
  constructor(pool: Pool) {
    this.pool = pool;
  }

  async listStreamIds(): Promise<readonly string[]> {
    const r = await this.pool.query<{ stream_id: string }>("SELECT stream_id FROM audit_streams ORDER BY stream_id");
    return r.rows.map((x) => x.stream_id);
  }

  async withStream<T>(streamId: string, fn: (tx: AuditTx) => Promise<{ commit: boolean; value: T }>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [streamId]);
      const db: Db = drizzle(client);
      const upsertHead = async (h: StreamHead) => {
        const v = fromHead(h);
        await db.insert(auditStreams).values(v).onConflictDoUpdate({ target: auditStreams.streamId, set: v });
      };
      const tx: AuditTx = {
        head: async () => {
          const r = await db.select().from(auditStreams).where(eq(auditStreams.streamId, streamId));
          return r[0] ? toHead(r[0]) : null;
        },
        entries: async (from, to) => (await db.select().from(auditEntries)
          .where(and(eq(auditEntries.streamId, streamId), gte(auditEntries.seqId, from), lte(auditEntries.seqId, to)))
          .orderBy(asc(auditEntries.seqId))).map(toEntry),
        allEntries: async () => (await db.select().from(auditEntries)
          .where(eq(auditEntries.streamId, streamId)).orderBy(asc(auditEntries.seqId))).map(toEntry),
        append: async (es, h) => {
          await upsertHead(h);
          if (es.length > 0) {
            await db.insert(auditEntries).values(es.map((e) => ({ streamId, seqId: e.seqId, rawLine: e.raw, prevHash: e.prevHash,
              entryHash: e.entryHash, monotonicNs: e.monotonicNs, wallUtc: e.wallUtc, eventKind: e.eventKind })));
          }
        },
        updateHead: upsertHead,
        addApproval: async (a) => { await db.insert(recoveryApprovals).values({ ...a }); },
        approvals: async (): Promise<RecoveryApproval[]> => (await db.select().from(recoveryApprovals)
          .where(eq(recoveryApprovals.streamId, streamId)).orderBy(asc(recoveryApprovals.approvedAt)))
          .map((r) => ({ ...r, approvedAt: new Date(r.approvedAt).toISOString() })),
      };
      const r = await fn(tx);
      await client.query(r.commit ? "COMMIT" : "ROLLBACK");
      return r.value;
    } catch (e) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }
}
