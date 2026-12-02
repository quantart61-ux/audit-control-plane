// In-memory adapter for the application ports (tests only). A transaction works on a copy and
// commits only if the callback returns commit: true, so a failed use case leaves the store unchanged.
import type { Alert, AlertBus, AuditRepository, AuditTx, RecoveryApproval, StoredEntry, StreamHead } from "../../packages/application/src/index.ts";

interface Stream { head: StreamHead; entries: StoredEntry[] }

export class MemoryRepo implements AuditRepository {
  streams = new Map<string, Stream>();
  approvals: RecoveryApproval[] = [];
  async listStreamIds(): Promise<readonly string[]> { return [...this.streams.keys()].sort(); }
  async withStream<T>(streamId: string, fn: (tx: AuditTx) => Promise<{ commit: boolean; value: T }>): Promise<T> {
    const cur = this.streams.get(streamId);
    let draft: Stream | undefined = cur && { head: { ...cur.head }, entries: [...cur.entries] };
    const newApprovals: RecoveryApproval[] = [];
    const tx: AuditTx = {
      head: async () => draft?.head ?? null,
      entries: async (from, to) => (draft?.entries ?? []).filter((e) => e.seqId >= from && e.seqId <= to),
      allEntries: async () => [...(draft?.entries ?? [])],
      append: async (es, head) => { draft = { head, entries: [...(draft?.entries ?? []), ...es] }; },
      updateHead: async (head) => { if (draft) draft = { ...draft, head }; },
      addApproval: async (a) => { newApprovals.push(a); },
      approvals: async () => this.approvals.filter((a) => a.streamId === streamId),
    };
    const r = await fn(tx);
    if (r.commit) {
      if (draft) this.streams.set(streamId, draft);
      this.approvals.push(...newApprovals);
    }
    return r.value;
  }
}

export class MemoryAlerts implements AlertBus {
  alerts: Alert[] = [];
  async publish(a: Alert): Promise<void> { this.alerts.push(a); }
}
