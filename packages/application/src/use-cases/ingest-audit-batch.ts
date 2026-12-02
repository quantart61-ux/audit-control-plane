// IngestAuditBatch (Tier 2 SPEC 4.2.1 + owner decisions): raw NDJSON from Tier 1 -> verified,
// stored with its exact bytes. Lines that overlap the stored chain must be byte-identical
// (idempotent retry) or the whole batch is refused as CONFLICT_TAMPER. New lines must continue the
// stored head (hash chain, seq_id, prev_hash) and every breaker step must be legal. All or nothing.
import {
  auditBreaker, GENESIS, parseBody, splitLine, splitLines, verifyChain,
  type ChainWarning, type DomainErrorCode, type Result, type Sha256HexFn, type BreakerState,
} from "@acp/domain";
import type { AlertBus, AuditRepository, StoredEntry, StreamHead } from "../ports/index.ts";

export interface IngestDeps {
  readonly repo: AuditRepository;
  readonly alerts: AlertBus;
  readonly sha: Sha256HexFn;
}

export interface IngestInput {
  readonly streamId: string;
  readonly payload: Uint8Array;
  readonly parentStreamId?: string;
}

export interface IngestResult {
  readonly ingested: number;
  readonly skipped: number;
  readonly headSeqId: bigint;
  readonly headHash: string;
  readonly breakerState: BreakerState;
  readonly trippedSeqId: bigint | null;
  readonly warnings: readonly ChainWarning[];
}

export type IngestError =
  | { readonly code: "VERIFY_FAILED"; readonly domainCode: DomainErrorCode; readonly line: number; readonly detail: string }
  | { readonly code: "CONFLICT_TAMPER"; readonly seqId: bigint; readonly line: number; readonly detail: string };

type Out = Result<IngestResult, IngestError>;
const verifyFailed = (domainCode: DomainErrorCode, line: number, detail: string): Out =>
  ({ ok: false, error: { code: "VERIFY_FAILED", domainCode, line, detail } });

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export async function ingestAuditBatch(deps: IngestDeps, input: IngestInput): Promise<Out> {
  return deps.repo.withStream(input.streamId, async (tx) => {
    const done = (value: Out, commit = false) => ({ commit, value });
    const stored = await tx.head();
    const head: StreamHead = stored ?? {
      streamId: input.streamId, parentStreamId: input.parentStreamId ?? null, headSeqId: -1n, headHash: GENESIS,
      lastMonotonicNs: null, breakerState: "NORMAL", trippedSeqId: null, integrity: "UNCHECKED", lastVerifiedAt: null,
    };
    const lines = splitLines(input.payload);
    if (!lines.ok || lines.value.length === 0) {
      return done({ ok: true, value: { ingested: 0, skipped: 0, headSeqId: head.headSeqId, headHash: head.headHash,
        breakerState: head.breakerState, trippedSeqId: head.trippedSeqId, warnings: [] } });
    }

    // Where does the batch start? Read seq_id of its first line (fully checked below either way).
    const first = splitLine(lines.value[0] as Uint8Array);
    if (!first.ok) return done(verifyFailed(first.error.code, 1, first.error.detail));
    const body = parseBody(first.value.body);
    if (!body.ok) return done(verifyFailed(body.error.code, 1, body.error.detail));
    const startSeq = body.value.get("seq_id");
    if (typeof startSeq !== "bigint" || startSeq < 0n) return done(verifyFailed("SEQ_MISMATCH", 1, "seq_id gap or reorder"));

    // Overlap with what is stored: must be byte-identical.
    let skip = 0;
    if (startSeq <= head.headSeqId) {
      const n = Number(head.headSeqId - startSeq + 1n);
      const old = await tx.entries(startSeq, head.headSeqId);
      for (let i = 0; i < Math.min(n, lines.value.length); i++) {
        const mine = old[i];
        if (mine === undefined || !sameBytes(mine.raw, lines.value[i] as Uint8Array)) {
          const seqId = startSeq + BigInt(i);
          await deps.alerts.publish({ streamId: input.streamId, kind: "CONFLICT_TAMPER", seqId,
            detail: `stored line for seq_id ${seqId} differs from the ingested one` });
          return done({ ok: false, error: { code: "CONFLICT_TAMPER", seqId, line: i + 1, detail: "bytes differ from the stored line" } });
        }
        skip++;
      }
    }
    const fresh = lines.value.slice(skip);
    if (fresh.length === 0) {
      return done({ ok: true, value: { ingested: 0, skipped: skip, headSeqId: head.headSeqId, headHash: head.headHash,
        breakerState: head.breakerState, trippedSeqId: head.trippedSeqId, warnings: [] } });
    }

    const chain = verifyChain(concat(fresh), deps.sha, {
      prevHash: head.headHash, nextSeqId: head.headSeqId + 1n,
      ...(head.lastMonotonicNs === null ? {} : { lastMonotonicNs: head.lastMonotonicNs }),
    });
    if (!chain.ok) return done(verifyFailed(chain.error.code, chain.error.line + skip, chain.error.detail));
    const breaker = auditBreaker(chain.value.entries, head.breakerState, head.trippedSeqId);
    if (!breaker.ok) return done(verifyFailed(breaker.error.code, breaker.error.line + skip, breaker.error.detail));

    const entries: StoredEntry[] = chain.value.entries.map((e) => {
      const ev = e.record.get("event");
      const kind = ev instanceof Map ? ev.get("kind") : undefined;
      const wall = e.record.get("wall_utc");
      return { seqId: e.seqId, raw: e.raw, prevHash: e.prevHash, entryHash: e.entryHash, monotonicNs: e.monotonicNs,
        wallUtc: typeof wall === "string" ? wall : null, eventKind: typeof kind === "string" ? kind : null };
    });
    const last = chain.value.entries[chain.value.entries.length - 1];
    const newHead: StreamHead = { ...head, headSeqId: chain.value.headSeqId, headHash: chain.value.headHash,
      lastMonotonicNs: last ? last.monotonicNs : head.lastMonotonicNs, breakerState: breaker.value.state,
      trippedSeqId: breaker.value.trippedSeqId,
      // new lines are not yet re-verified by the worker; a detected tamper is never hidden
      integrity: head.integrity === "TAMPER_DETECTED" ? "TAMPER_DETECTED" : "UNCHECKED" };
    await tx.append(entries, newHead);
    return done({ ok: true, value: { ingested: entries.length, skipped: skip, headSeqId: newHead.headSeqId,
      headHash: newHead.headHash, breakerState: newHead.breakerState, trippedSeqId: newHead.trippedSeqId,
      warnings: chain.value.warnings.map((w) => ({ ...w, line: w.line + skip })) } }, true);
  });
}
