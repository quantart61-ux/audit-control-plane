// BreakerStateMachine as an AUDITOR (owner decision 4): the state is read from what Tier 1 logged,
// never recomputed (Tier 1's step() also depends on time and on a window not in the log).
// Checked: every transition record is a step Tier 1's step() can produce (governance/breaker.py),
// and the state never becomes LESS restrictive without a record. Becoming TRIPPED without a record
// is allowed: Tier 1 forces TRIPPED when a write fails or STATE is lost (fail-closed).
// Not checked: the K clean evaluations before NORMAL (not reconstructible from the log; Tier 1's
// own golden fixture tripped_ack_normal goes RECOVERY_PENDING -> NORMAL right after the ack).
import { domainError, err, ok, type Result } from "../errors/result.ts";
import type { ChainError, VerifiedEntry } from "./verify-chain.ts";

export type BreakerState = "NORMAL" | "DEGRADED" | "TRIPPED" | "RECOVERY_PENDING";
const STATES: ReadonlySet<string> = new Set(["NORMAL", "DEGRADED", "TRIPPED", "RECOVERY_PENDING"]);
const HARD: ReadonlySet<string> = new Set(["HARD_DEADLINE", "NON_FINITE", "INVARIANT_BREACH", "ABI_MISMATCH", "AUDIT_WRITE_FAILED"]);

/** (kind, from) -> the `to` states Tier 1's step() can log. A step is logged only when the state
 *  changes, or for a hard fault. */
function legal(kind: string, from: BreakerState): readonly BreakerState[] {
  if (HARD.has(kind)) return ["TRIPPED"];
  if (kind === "HUMAN_ACK") return from === "TRIPPED" ? ["RECOVERY_PENDING"] : [];
  if (kind === "SOFT_SLOW") return from === "NORMAL" ? ["DEGRADED"] : from === "RECOVERY_PENDING" ? ["TRIPPED"] : [];
  // OK can also degrade NORMAL when the loaded `recent` window already holds slow_n slow results
  // (e.g. a Config change between runs): found by the exhaustive search over Tier 1's step().
  if (kind === "OK") return from === "DEGRADED" || from === "RECOVERY_PENDING" ? ["NORMAL"] : from === "NORMAL" ? ["DEGRADED"] : [];
  return [];
}
const BREAKER_KINDS: ReadonlySet<string> = new Set([...HARD, "HUMAN_ACK", "SOFT_SLOW", "OK"]);

export interface BreakerAudit {
  readonly state: BreakerState;
  readonly transitions: number;
  readonly trippedSeqId: bigint | null; // seq_id of the record at which the state last became TRIPPED
}

const bad = (line: number, detail: string): Result<never, ChainError> =>
  err({ ...domainError("INVALID_BREAKER_TRANSITION", detail), line });

/** May the state go from `cur` to `next` with no record? Only into TRIPPED. */
const silentOk = (cur: BreakerState, next: string) => next === cur || next === "TRIPPED";

export function auditBreaker(
  entries: readonly VerifiedEntry[],
  initial: BreakerState = "NORMAL",
  initialTrippedSeqId: bigint | null = null,
): Result<BreakerAudit, ChainError> {
  let cur = initial;
  let tripped = initialTrippedSeqId;
  const move = (next: BreakerState, seq: bigint) => {
    if (next === "TRIPPED" && cur !== "TRIPPED") tripped = seq;
    cur = next;
  };
  let transitions = 0;
  for (const e of entries) {
    const ev = e.record.get("event");
    if (!(ev instanceof Map)) continue;
    const kind = ev.get("kind");
    if (typeof kind !== "string") continue;
    if (kind === "REBASELINE" || (kind === "AUDIT_WRITE_FAILED" && ev.get("backfill") === true)) {
      move("TRIPPED", e.seqId);
      continue;
    }
    if (kind === "RUN") {
      const s = ev.get("state");
      if (typeof s !== "string" || !STATES.has(s)) return bad(e.line, `RUN state ${String(s)} is not a breaker state`);
      if (!silentOk(cur, s)) return bad(e.line, `RUN shows ${s} but the log is at ${cur} (state rose with no record)`);
      move(s as BreakerState, e.seqId);
      continue;
    }
    if (!BREAKER_KINDS.has(kind) || !ev.has("from") || !ev.has("to")) continue;
    const from = ev.get("from"), to = ev.get("to");
    if (typeof from !== "string" || !STATES.has(from) || typeof to !== "string" || !STATES.has(to)) {
      return bad(e.line, `${kind}: from/to are not breaker states`);
    }
    if (!silentOk(cur, from)) return bad(e.line, `${kind} from ${from} but the log is at ${cur} (state rose with no record)`);
    if (!legal(kind, from as BreakerState).includes(to as BreakerState)) return bad(e.line, `${kind}: ${from} -> ${to} is not a Tier 1 step`);
    move(to as BreakerState, e.seqId);
    transitions++;
  }
  return ok({ state: cur, transitions, trippedSeqId: tripped });
}
