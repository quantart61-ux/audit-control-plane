// The worker's job (SPEC 5.3): run VerifyChainIntegrity on every stream, one at a time.
import type { IntegrityReport, VerifyDeps } from "./verify-chain-integrity.ts";
import { verifyChainIntegrity } from "./verify-chain-integrity.ts";

export interface StreamCheck {
  readonly streamId: string;
  readonly report: IntegrityReport | null; // null if the stream vanished between list and check
}

export async function verifyAllStreams(deps: VerifyDeps): Promise<readonly StreamCheck[]> {
  const out: StreamCheck[] = [];
  for (const streamId of await deps.repo.listStreamIds()) {
    const r = await verifyChainIntegrity(deps, { streamId });
    out.push({ streamId, report: r.ok ? r.value : null });
  }
  return out;
}
