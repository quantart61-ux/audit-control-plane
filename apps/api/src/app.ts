// HTTP API (Tier 2 SPEC 5.2). Ingest takes the body as RAW BYTES (application/x-ndjson), never as
// JSON. 64-bit values go out as strings; in event payloads an int64 is {"$int":"..."} and a
// non-finite float stays {"$nf":"NaN"|"+Inf"|"-Inf"} (Tier 1 reserves `$` keys, so no collision).
import {
  ingestAuditBatch, recordRecoveryApproval,
  type AlertBus, type AuditRepository, type Clock, type IdGenerator, type RecoveryApproval, type StoredEntry,
} from "@acp/application";
import { NonFinite, parseBody, splitLine, type JsonValue, type Sha256HexFn } from "@acp/domain";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";

export interface AppDeps {
  readonly repo: AuditRepository;
  readonly alerts: AlertBus;
  readonly sha: Sha256HexFn;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly ping: () => Promise<boolean>;
  readonly maxBodyBytes: number;
}

export const NOT_UNLOCKED_NOTICE =
  "Approval Ledger Only. Approving here does NOT unlock the Tier 1 circuit breaker. Run `risk_cli ack` manually on Tier 1 and ingest the resulting log batch.";

const StreamParams = z.object({ streamId: z.string().regex(/^[A-Za-z0-9._-]{1,128}$/) }).strict();
const IngestQuery = z.object({ parent: z.string().regex(/^[A-Za-z0-9._-]{1,128}$/).optional() }).strict();
const EntriesQuery = z.object({
  afterSeq: z.string().regex(/^-?[0-9]{1,19}$/).default("-1"),
  limit: z.string().regex(/^[0-9]{1,4}$/).default("100").transform(Number).pipe(z.number().int().min(1).max(1000)),
}).strict();
const ApprovalBody = z.object({ operatorId: z.string().min(1).max(200), reason: z.string().min(1).max(2000) }).strict();

function jsonSafe(v: JsonValue): unknown {
  if (typeof v === "bigint") return { $int: v.toString() };
  if (v instanceof NonFinite) return { $nf: v.kind };
  if (Array.isArray(v)) return v.map(jsonSafe);
  if (v instanceof Map) return Object.fromEntries([...v].map(([k, x]) => [k, jsonSafe(x)]));
  return v;
}

function entryView(e: StoredEntry) {
  const line = splitLine(e.raw);
  const body = line.ok ? parseBody(line.value.body) : null;
  const event = body?.ok ? body.value.get("event") : undefined;
  return { seqId: e.seqId.toString(), eventKind: e.eventKind, entryHash: e.entryHash, prevHash: e.prevHash,
    wallUtc: e.wallUtc, monotonicNs: e.monotonicNs.toString(), event: event === undefined ? null : jsonSafe(event) };
}

const approvalView = (a: RecoveryApproval) => ({ ...a, trippedSeqId: a.trippedSeqId.toString() });

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, bodyLimit: deps.maxBodyBytes });
  app.addContentTypeParser("application/x-ndjson", { parseAs: "buffer", bodyLimit: deps.maxBodyBytes },
    (_req, body, done) => done(null, body));

  const badRequest = (issues: unknown) => ({ error: "BAD_REQUEST", issues });

  app.post("/v1/streams/:streamId/ingest", async (req, reply) => {
    const p = StreamParams.safeParse(req.params), q = IngestQuery.safeParse(req.query);
    if (!p.success || !q.success) return reply.code(400).send(badRequest((p.error ?? q.error)?.issues));
    if ((req.headers["content-type"] ?? "").split(";")[0]?.trim() !== "application/x-ndjson" || !Buffer.isBuffer(req.body)) {
      return reply.code(415).send({ error: "UNSUPPORTED_MEDIA_TYPE", expected: "application/x-ndjson" });
    }
    const r = await ingestAuditBatch(deps, { streamId: p.data.streamId, payload: new Uint8Array(req.body),
      ...(q.data.parent === undefined ? {} : { parentStreamId: q.data.parent }) });
    if (!r.ok) {
      if (r.error.code === "CONFLICT_TAMPER") {
        return reply.code(409).send({ error: "CONFLICT_TAMPER", seqId: r.error.seqId.toString(), line: r.error.line, detail: r.error.detail });
      }
      return reply.code(422).send({ error: "VERIFY_FAILED", code: r.error.domainCode, line: r.error.line, detail: r.error.detail });
    }
    const v = r.value;
    return reply.code(201).send({ ingested: v.ingested, skipped: v.skipped, headSeqId: v.headSeqId.toString(),
      headHash: v.headHash, breakerState: v.breakerState, warnings: v.warnings });
  });

  app.get("/v1/streams/:streamId/status", async (req, reply) => {
    const p = StreamParams.safeParse(req.params);
    if (!p.success) return reply.code(400).send(badRequest(p.error.issues));
    const out = await deps.repo.withStream(p.data.streamId, async (tx) => {
      const head = await tx.head();
      const approvals = head ? (await tx.approvals()).slice(-20).map(approvalView) : [];
      return { commit: false, value: head && { ...head, headSeqId: head.headSeqId.toString(),
        lastMonotonicNs: head.lastMonotonicNs?.toString() ?? null, trippedSeqId: head.trippedSeqId?.toString() ?? null, approvals } };
    });
    return out === null ? reply.code(404).send({ error: "STREAM_NOT_FOUND" }) : reply.send(out);
  });

  app.get("/v1/streams/:streamId/entries", async (req, reply) => {
    const p = StreamParams.safeParse(req.params), q = EntriesQuery.safeParse(req.query);
    if (!p.success || !q.success) return reply.code(400).send(badRequest((p.error ?? q.error)?.issues));
    const after = BigInt(q.data.afterSeq), limit = q.data.limit;
    const out = await deps.repo.withStream(p.data.streamId, async (tx) => {
      const head = await tx.head();
      if (head === null) return { commit: false, value: null };
      const rows = await tx.entries(after + 1n, after + BigInt(limit));
      const last = rows[rows.length - 1];
      return { commit: false, value: { entries: rows.map(entryView),
        nextAfterSeq: last !== undefined && last.seqId < head.headSeqId ? last.seqId.toString() : null } };
    });
    return out === null ? reply.code(404).send({ error: "STREAM_NOT_FOUND" }) : reply.send(out);
  });

  app.post("/v1/streams/:streamId/approvals", async (req, reply) => {
    const p = StreamParams.safeParse(req.params), b = ApprovalBody.safeParse(req.body);
    if (!p.success || !b.success) return reply.code(400).send(badRequest((p.error ?? b.error)?.issues));
    const r = await recordRecoveryApproval(deps, { streamId: p.data.streamId, ...b.data });
    if (!r.ok) {
      const code = r.error.code === "STREAM_NOT_FOUND" ? 404 : r.error.code === "NOT_TRIPPED" ? 409 : 400;
      return reply.code(code).send({ error: r.error.code, detail: r.error.detail });
    }
    return reply.code(201).send({ approval: approvalView(r.value.approval), tier1Command: r.value.tier1Command, notice: NOT_UNLOCKED_NOTICE });
  });

  app.get("/v1/streams", async (_req, reply) => {
    const streams = [];
    for (const id of await deps.repo.listStreamIds()) {
      const h = await deps.repo.withStream(id, async (tx) => ({ commit: false, value: await tx.head() }));
      if (h) streams.push({ streamId: h.streamId, breakerState: h.breakerState, integrity: h.integrity,
        headSeqId: h.headSeqId.toString(), parentStreamId: h.parentStreamId });
    }
    return reply.send({ streams });
  });

  app.get("/health", async (_req, reply) => {
    const ok = await deps.ping().catch(() => false);
    return reply.code(ok ? 200 : 503).send({ status: ok ? "ok" : "degraded", database: ok ? "ok" : "unreachable" });
  });

  await app.ready();
  return app;
}
