// RecordRecoveryApproval (SPEC 4.2.3): a ledger entry only. It never writes the audit log and never
// changes the breaker state; the operator still runs `risk_cli ack` on Tier 1 (SPEC 1, hard boundary).
import type { Result } from "@acp/domain";
import type { AuditRepository, Clock, IdGenerator, RecoveryApproval } from "../ports/index.ts";

export type ApprovalError = { readonly code: "INVALID_INPUT" | "STREAM_NOT_FOUND" | "NOT_TRIPPED"; readonly detail: string };

export interface ApprovalResult {
  readonly approval: RecoveryApproval;
  readonly tier1Command: string;
}

export async function recordRecoveryApproval(
  deps: { readonly repo: AuditRepository; readonly clock: Clock; readonly ids: IdGenerator },
  input: { readonly streamId: string; readonly operatorId: string; readonly reason: string },
): Promise<Result<ApprovalResult, ApprovalError>> {
  const operatorId = input.operatorId.trim();
  const reason = input.reason.trim();
  if (operatorId === "" || reason === "") {
    return { ok: false, error: { code: "INVALID_INPUT", detail: "operatorId and reason must not be empty" } };
  }
  return deps.repo.withStream<Result<ApprovalResult, ApprovalError>>(input.streamId, async (tx) => {
    const head = await tx.head();
    if (head === null) return { commit: false, value: { ok: false, error: { code: "STREAM_NOT_FOUND", detail: input.streamId } } };
    if (head.breakerState !== "TRIPPED") {
      return { commit: false, value: { ok: false, error: { code: "NOT_TRIPPED", detail: `stream is ${head.breakerState}` } } };
    }
    const approval: RecoveryApproval = { id: deps.ids.newId(), streamId: input.streamId,
      trippedSeqId: head.trippedSeqId ?? head.headSeqId, operatorId, reason, approvedAt: deps.clock.now() };
    await tx.addApproval(approval);
    const tier1Command = `python -m governance.risk_cli ack --log <LOG> --state <STATE> --by ${JSON.stringify(operatorId)}`;
    return { commit: true, value: { ok: true, value: { approval, tier1Command } } };
  });
}
