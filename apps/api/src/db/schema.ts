// Drizzle mirror of schema.sql (the SQL file is what gets applied; tests check both agree).
import { bigint, char, customType, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => "bytea",
  toDriver: (v) => Buffer.from(v.buffer, v.byteOffset, v.byteLength),
  fromDriver: (v) => new Uint8Array(v),
});

export const auditStreams = pgTable("audit_streams", {
  streamId: text("stream_id").primaryKey(),
  parentStreamId: text("parent_stream_id"),
  headSeqId: bigint("head_seq_id", { mode: "bigint" }).notNull(),
  headHash: char("head_hash", { length: 64 }).notNull(),
  lastMonotonicNs: bigint("last_monotonic_ns", { mode: "bigint" }),
  breakerState: text("breaker_state").notNull(),
  trippedSeqId: bigint("tripped_seq_id", { mode: "bigint" }),
  integrityStatus: text("integrity_status").notNull(),
  lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true, mode: "string" }),
});

export const auditEntries = pgTable("audit_entries", {
  streamId: text("stream_id").notNull(),
  seqId: bigint("seq_id", { mode: "bigint" }).notNull(),
  rawLine: bytea("raw_line").notNull(),
  prevHash: char("prev_hash", { length: 64 }).notNull(),
  entryHash: char("entry_hash", { length: 64 }).notNull(),
  monotonicNs: bigint("monotonic_ns", { mode: "bigint" }).notNull(),
  wallUtc: text("wall_utc"),
  eventKind: text("event_kind"),
  ingestedAt: timestamp("ingested_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.streamId, t.seqId] })]);

export const recoveryApprovals = pgTable("recovery_approvals", {
  id: text("id").primaryKey(),
  streamId: text("stream_id").notNull(),
  trippedSeqId: bigint("tripped_seq_id", { mode: "bigint" }).notNull(),
  operatorId: text("operator_id").notNull(),
  reason: text("reason").notNull(),
  approvedAt: timestamp("approved_at", { withTimezone: true, mode: "string" }).notNull(),
});
