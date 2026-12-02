// Ports: what the use cases need from the outside. Adapters (PostgreSQL, alerts) live in apps/.
import type { BreakerState } from "@acp/domain";

export type IntegrityStatus = "UNCHECKED" | "HEALTHY" | "TAMPER_DETECTED";

export interface StreamHead {
  readonly streamId: string;
  readonly parentStreamId: string | null; // set when a Tier 1 REBASELINE started this stream
  readonly headSeqId: bigint; // -1 when empty
  readonly headHash: string;
  readonly lastMonotonicNs: bigint | null;
  readonly breakerState: BreakerState;
  readonly trippedSeqId: bigint | null;
  readonly integrity: IntegrityStatus;
}

export interface StoredEntry {
  readonly seqId: bigint;
  readonly raw: Uint8Array; // the exact Tier 1 line, including its 0x0A
  readonly prevHash: string;
  readonly entryHash: string;
  readonly monotonicNs: bigint;
  readonly wallUtc: string | null;
  readonly eventKind: string | null;
}

/** One stream, locked for the duration of the callback. Writes are committed only when the
 *  callback returns commit: true; otherwise nothing it wrote is kept. */
export interface AuditTx {
  head(): Promise<StreamHead | null>;
  entries(fromSeq: bigint, toSeq: bigint): Promise<readonly StoredEntry[]>;
  append(entries: readonly StoredEntry[], head: StreamHead): Promise<void>;
}

export interface AuditRepository {
  withStream<T>(streamId: string, fn: (tx: AuditTx) => Promise<{ commit: boolean; value: T }>): Promise<T>;
}

export interface Alert {
  readonly streamId: string;
  readonly kind: "CONFLICT_TAMPER" | "TAMPER_DETECTED";
  readonly seqId: bigint | null;
  readonly detail: string;
}

export interface AlertBus {
  publish(alert: Alert): Promise<void>;
}
