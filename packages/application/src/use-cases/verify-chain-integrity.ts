// VerifyChainIntegrity (SPEC 4.2.2): re-verify a stored stream from genesis using ONLY the stored
// raw bytes, then check that the indexed columns and the stored breaker state agree with them.
// Records HEALTHY or TAMPER_DETECTED on the stream and raises an alert on tamper.
import { auditBreaker, verifyChain, type DomainErrorCode, type Result, type Sha256HexFn } from "@acp/domain";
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
  return deps.repo.withStream<Result<IntegrityReport, { readonly code: "STREAM_NOT_FOUND" }>>(input.streamId, async (tx) => {
    const head = await tx.head();
    if (head === null) return { commit: false, value: { ok: false, error: { code: "STREAM_NOT_FOUND" } } };
    const rows = await tx.allEntries();
    const report = ((): IntegrityReport => {
      const tamper = (seqId: bigint | null, domainCode: IntegrityCode, detail: string): IntegrityReport =>
        ({ status: "TAMPER_DETECTED", seqId, domainCode, detail });
      const chain = verifyChain(concat(rows), deps.sha, undefined, head.headHash);
      if (!chain.ok) {
        const seq = chain.error.line > 0 ? BigInt(chain.error.line - 1) : null;
        return tamper(seq, chain.error.code, chain.error.detail);
      }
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
      if (chain.value.headSeqId !== head.headSeqId) return tamper(null, "HEAD_MISMATCH", "stored head seq_id disagrees with the rows");
      const breaker = auditBreaker(chain.value.entries);
      if (!breaker.ok) return tamper(BigInt(breaker.error.line - 1), breaker.error.code, breaker.error.detail);
      if (breaker.value.state !== head.breakerState || breaker.value.trippedSeqId !== head.trippedSeqId) {
        return tamper(null, "BREAKER_STATE_MISMATCH", `stored ${head.breakerState}, the log says ${breaker.value.state}`);
      }
      return { status: "HEALTHY", entries: rows.length };
    })();
    await tx.updateHead({ ...head, integrity: report.status, lastVerifiedAt: deps.clock.now() });
    if (report.status === "TAMPER_DETECTED") {
      await deps.alerts.publish({ streamId: input.streamId, kind: "TAMPER_DETECTED", seqId: report.seqId,
        detail: `${report.domainCode}: ${report.detail}` });
    }
    return { commit: true, value: { ok: true, value: report } };
  });
}
