// In-memory adapter for the application ports (tests only). A transaction works on a copy and
// commits only if the callback returns ok, so a failed ingest leaves the store unchanged.
import type { AuditRepository, AuditTx, StoredEntry, StreamHead, Alert, AlertBus } from "../../packages/application/src/index.ts";

interface Stream { head: StreamHead; entries: StoredEntry[] }

export class MemoryRepo implements AuditRepository {
  streams = new Map<string, Stream>();
  async withStream<T>(streamId: string, fn: (tx: AuditTx) => Promise<{ commit: boolean; value: T }>): Promise<T> {
    const cur = this.streams.get(streamId);
    let draft: Stream | undefined = cur && { head: { ...cur.head }, entries: [...cur.entries] };
    const tx: AuditTx = {
      head: async () => draft?.head ?? null,
      entries: async (from, to) => (draft?.entries ?? []).filter((e) => e.seqId >= from && e.seqId <= to),
      append: async (es, head) => { draft = { head, entries: [...(draft?.entries ?? []), ...es] }; },
    };
    const r = await fn(tx);
    if (r.commit && draft) this.streams.set(streamId, draft);
    return r.value;
  }
}

export class MemoryAlerts implements AlertBus {
  alerts: Alert[] = [];
  async publish(a: Alert): Promise<void> { this.alerts.push(a); }
}
