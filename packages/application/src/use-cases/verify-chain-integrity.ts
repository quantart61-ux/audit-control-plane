// VerifyChainIntegrity (SPEC 4.2.2): re-verify a stored stream from genesis using ONLY the stored
// raw bytes, page by page (memory bounded by pageSize, not by the stream length), then check that the
// indexed columns and the stored head and breaker state agree with them. Records HEALTHY or
// TAMPER_DETECTED on the stream and raises an alert on tamper.
import { auditBreaker, GENESIS, verifyChain, type BreakerState, type DomainErrorCode, type Result, type Sha256HexFn } from "@acp/domain";
import type { AlertBus, AuditRepository, Clock, StoredEntry } from "../ports/index.ts";

export type IntegrityCode = DomainErrorCode | "INDEX_MISMATCH" | "BREAKER_STATE_MISMATCH";

export type IntegrityReport =
  | { readonly status: "HEALTHY"; readonly entries: number }
  | { readonly status: "TAMPER_DETECTED"; readonly seqId: bigint | null; readonly domainCode: IntegrityCode; readonly detail: string };

export interface VerifyDeps {
  readonly repo: AuditRepository;
  readonly alerts: AlertBus;
  readonly sha: Sha256HexFn;
  readonly clock: Clock;
  readonly pageSize?: number; // rows read at once (default 1000)
}

function concat(parts: readonly StoredEntry[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.raw.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p.raw, at); at += p.raw.length; }
  return out;
}

export async function verifyChainIntegrity(
  deps: VerifyDeps,
  input: { readonly streamId: string },
): Promise<Result<IntegrityReport, { readonly code: "STREAM_NOT_FOUND" }>> {
  const page = BigInt(Math.max(1, deps.pageSize ?? 1000));
  return deps.repo.withStream<Result<IntegrityReport, { readonly code: "STREAM_NOT_FOUND" }>>(input.streamId, async (tx) => {
    const head = await tx.head();
    if (head === null) return { commit: false, value: { ok: false, error: { code: "STREAM_NOT_FOUND" } } };
    const tamper = (seqId: bigint | null, domainCode: IntegrityCode, detail: string): IntegrityReport =>
      ({ status: "TAMPER_DETECTED", seqId, domainCode, detail });

    const report = await (async (): Promise<IntegrityReport> => {
      let prevHash = GENESIS, next = 0n, lastMono: bigint | undefined, count = 0;
      let state: BreakerState = "NORMAL", tripped: bigint | null = null;
      for (;;) {
        const rows = await tx.entries(next, next + page - 1n);
        if (rows.length === 0) break;
        if (rows.some((r, i) => r.seqId !== next + BigInt(i))) {
          const at = rows.findIndex((r, i) => r.seqId !== next + BigInt(i));
          return tamper(next + BigInt(at), "SEQ_MISMATCH", "stored rows are not consecutive");
        }
        const chain = verifyChain(concat(rows), deps.sha,
          { prevHash, nextSeqId: next, ...(lastMono === undefined ? {} : { lastMonotonicNs: lastMono }) });
        if (!chain.ok) return tamper(next + BigInt(Math.max(chain.error.line - 1, 0)), chain.error.code, chain.error.detail);
        for (const [i, e] of chain.value.entries.entries()) {
          const row = rows[i] as StoredEntry;
          const ev = e.record.get("event");
          const kind = ev instanceof Map && typeof ev.get("kind") === "string" ? ev.get("kind") : null;
          const wall = e.record.get("wall_utc");
          if (row.seqId !== e.seqId || row.entryHash !== e.entryHash || row.prevHash !== e.prevHash
            || row.monotonicNs !== e.monotonicNs || row.eventKind !== kind || row.wallUtc !== (typeof wall === "string" ? wall : null)) {
            return tamper(e.seqId, "INDEX_MISMATCH", `indexed columns of seq_id ${e.seqId} disagree with its raw line`);
          }
        }
        const breaker = auditBreaker(chain.value.entries, state, tripped);
        if (!breaker.ok) return tamper(next + BigInt(breaker.error.line - 1), breaker.error.code, breaker.error.detail);
        state = breaker.value.state; tripped = breaker.value.trippedSeqId;
        prevHash = chain.value.headHash; next = chain.value.headSeqId + 1n;
        lastMono = chain.value.entries[chain.value.entries.length - 1]?.monotonicNs ?? lastMono;
        count += rows.length;
        if (BigInt(rows.length) < page) break;
      }
      if (prevHash !== head.headHash || next - 1n !== head.headSeqId) {
        return tamper(null, "HEAD_MISMATCH", "head mismatch (rows truncated, missing or replaced)");
      }
      if (state !== head.breakerState || tripped !== head.trippedSeqId) {
        return tamper(null, "BREAKER_STATE_MISMATCH", `stored ${head.breakerState}, the log says ${state}`);
      }
      return { status: "HEALTHY", entries: count };
    })();
    await tx.updateHead({ ...head, integrity: report.status, lastVerifiedAt: deps.clock.now() });
    if (report.status === "TAMPER_DETECTED") {
      await deps.alerts.publish({ streamId: input.streamId, kind: "TAMPER_DETECTED", seqId: report.seqId,
        detail: `${report.domainCode}: ${report.detail}` });
    }
    return { commit: true, value: { ok: true, value: report } };
  });
}
