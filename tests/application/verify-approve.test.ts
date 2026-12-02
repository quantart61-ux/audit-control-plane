import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { ingestAuditBatch, recordRecoveryApproval, verifyChainIntegrity } from "../../packages/application/src/index.ts";
import { MemoryAlerts, MemoryRepo } from "./memory-repo.ts";

const sha = (cs: readonly Uint8Array[]) => { const h = createHash("sha256"); for (const c of cs) h.update(c); return h.digest("hex"); };
const hex = (prev: string, body: string) => createHash("sha256").update(prev, "ascii").update(body).digest("hex");
function lines(events: string[]): string[] {
  let prev = "0".repeat(64);
  return events.map((ev, i) => {
    const body = `{"event":${ev},"monotonic_ns":${1000 + i},"prev_hash":"${prev}","seq_id":${i},"v":2}`;
    prev = hex(prev, body);
    return `${body.slice(0, -1)},"entry_hash":"${prev}"}\n`;
  });
}
const bytes = (ls: string[]) => new Uint8Array(Buffer.from(ls.join("")));
const RUN = (s: string) => `{"kind":"RUN","state":"${s}"}`;
const TRIP = [RUN("NORMAL"), `{"kind":"NON_FINITE","from":"NORMAL","to":"TRIPPED"}`, RUN("TRIPPED")];

let repo: MemoryRepo, alerts: MemoryAlerts, n: number;
const clock = { now: () => "2026-12-02T08:00:00.000Z" };
const ids = { newId: () => `id-${++n}` };
beforeEach(() => { repo = new MemoryRepo(); alerts = new MemoryAlerts(); n = 0; });
const ingest = (ls: string[], streamId = "s1") => ingestAuditBatch({ repo, alerts, sha }, { streamId, payload: bytes(ls) });
const verify = (streamId = "s1") => verifyChainIntegrity({ repo, alerts, sha, clock }, { streamId });
const approve = (operatorId: string, reason: string, streamId = "s1") =>
  recordRecoveryApproval({ repo, clock, ids }, { streamId, operatorId, reason });

describe("VerifyChainIntegrity", () => {
  it("unknown stream -> STREAM_NOT_FOUND", async () => {
    expect(await verify("nope")).toMatchObject({ ok: false, error: { code: "STREAM_NOT_FOUND" } });
  });
  it("a clean stream is HEALTHY and the run is recorded", async () => {
    await ingest(lines(TRIP));
    expect(await verify()).toMatchObject({ ok: true, value: { status: "HEALTHY", entries: 3 } });
    expect(repo.streams.get("s1")!.head).toMatchObject({ integrity: "HEALTHY", lastVerifiedAt: clock.now() });
    expect(alerts.alerts).toEqual([]);
  });
  it("one changed byte in a stored raw line -> TAMPER_DETECTED at that seq, recorded, alert", async () => {
    await ingest(lines(TRIP));
    const e = repo.streams.get("s1")!.entries[1]!;
    const raw = new Uint8Array(e.raw); raw[12] = raw[12]! ^ 1;
    repo.streams.get("s1")!.entries[1] = { ...e, raw };
    expect(await verify()).toMatchObject({ ok: true, value: { status: "TAMPER_DETECTED", seqId: 1n, domainCode: "HASH_MISMATCH" } });
    expect(repo.streams.get("s1")!.head.integrity).toBe("TAMPER_DETECTED");
    expect(alerts.alerts).toMatchObject([{ kind: "TAMPER_DETECTED", seqId: 1n }]);
  });
  it("a deleted last row -> TAMPER_DETECTED (head mismatch)", async () => {
    await ingest(lines(TRIP));
    repo.streams.get("s1")!.entries.pop();
    expect(await verify()).toMatchObject({ ok: true, value: { status: "TAMPER_DETECTED", domainCode: "HEAD_MISMATCH" } });
  });
  it("all rows replaced by a different valid chain of the same length -> TAMPER_DETECTED (stored head)", async () => {
    await ingest(lines(TRIP));
    await ingest(lines([RUN("NORMAL"), RUN("NORMAL"), RUN("NORMAL")]), "other");
    repo.streams.get("s1")!.entries = [...repo.streams.get("other")!.entries];
    expect(await verify()).toMatchObject({ ok: true, value: { status: "TAMPER_DETECTED", domainCode: "HEAD_MISMATCH" } });
  });
  it("indexed columns that disagree with the raw line -> TAMPER_DETECTED", async () => {
    await ingest(lines(TRIP));
    const s = repo.streams.get("s1")!;
    s.entries[2] = { ...s.entries[2]!, eventKind: "OK" };
    expect(await verify()).toMatchObject({ ok: true, value: { status: "TAMPER_DETECTED", seqId: 2n, domainCode: "INDEX_MISMATCH" } });
  });
  it("a stored breaker state that the log does not support -> TAMPER_DETECTED", async () => {
    await ingest(lines(TRIP));
    const s = repo.streams.get("s1")!;
    s.head = { ...s.head, breakerState: "NORMAL" };
    expect(await verify()).toMatchObject({ ok: true, value: { status: "TAMPER_DETECTED", domainCode: "BREAKER_STATE_MISMATCH" } });
  });
  it("a later ingest marks a HEALTHY stream UNCHECKED, but never hides TAMPER_DETECTED", async () => {
    const ls = lines([...TRIP, RUN("TRIPPED"), RUN("TRIPPED")]);
    await ingest(ls.slice(0, 3)); await verify();
    await ingest(ls.slice(3, 4));
    expect(repo.streams.get("s1")!.head.integrity).toBe("UNCHECKED");
    const s = repo.streams.get("s1")!; s.head = { ...s.head, integrity: "TAMPER_DETECTED" };
    await ingest(ls.slice(4));
    expect(repo.streams.get("s1")!.head.integrity).toBe("TAMPER_DETECTED");
  });
});

describe("RecordRecoveryApproval (ledger only: never unlocks Tier 1)", () => {
  it("records an approval for a TRIPPED stream, referencing the tripping record, with the Tier 1 command", async () => {
    await ingest(lines(TRIP));
    const before = { ...repo.streams.get("s1")!.head };
    const r = await approve(" alice ", " checked the NaN input ");
    expect(r).toMatchObject({ ok: true, value: { approval: { id: "id-1", streamId: "s1", trippedSeqId: 1n, operatorId: "alice",
      reason: "checked the NaN input", approvedAt: clock.now() } } });
    expect(r.ok && r.value.tier1Command).toContain("risk_cli ack");
    expect(repo.streams.get("s1")!.head).toEqual(before);           // breaker state unchanged
    expect(repo.streams.get("s1")!.entries).toHaveLength(3);         // the log is never written
    expect(repo.approvals).toHaveLength(1);
  });
  it("refuses a stream that is not TRIPPED", async () => {
    await ingest(lines([RUN("NORMAL")]));
    expect(await approve("alice", "x")).toMatchObject({ ok: false, error: { code: "NOT_TRIPPED" } });
    expect(repo.approvals).toHaveLength(0);
  });
  it("refuses an unknown stream and empty operator or reason", async () => {
    expect(await approve("alice", "x", "nope")).toMatchObject({ ok: false, error: { code: "STREAM_NOT_FOUND" } });
    await ingest(lines(TRIP));
    expect(await approve("  ", "x")).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    expect(await approve("alice", "")).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    expect(repo.approvals).toHaveLength(0);
  });
});
