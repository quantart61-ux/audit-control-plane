import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ingestAuditBatch, verifyAllStreams } from "../../packages/application/src/index.ts";
import { MemoryAlerts, MemoryRepo } from "./memory-repo.ts";

const sha = (cs: readonly Uint8Array[]) => { const h = createHash("sha256"); for (const c of cs) h.update(c); return h.digest("hex"); };
const line = (ev: string) => {
  const body = `{"event":${ev},"monotonic_ns":1,"prev_hash":"${"0".repeat(64)}","seq_id":0,"v":2}`;
  const h = createHash("sha256").update("0".repeat(64), "ascii").update(body).digest("hex");
  return new Uint8Array(Buffer.from(`${body.slice(0, -1)},"entry_hash":"${h}"}\n`));
};

describe("verifyAllStreams (worker pass)", () => {
  it("checks every stream and reports each one", async () => {
    const repo = new MemoryRepo(), alerts = new MemoryAlerts();
    for (const id of ["a", "b", "c"]) await ingestAuditBatch({ repo, alerts, sha }, { streamId: id, payload: line('{"kind":"X"}') });
    const e = repo.streams.get("b")!.entries[0]!;
    const raw = new Uint8Array(e.raw); raw[5] = raw[5]! ^ 1;
    repo.streams.get("b")!.entries[0] = { ...e, raw };
    const r = await verifyAllStreams({ repo, alerts, sha, clock: { now: () => "t" } });
    expect(r.map((c) => [c.streamId, c.report?.status])).toEqual([["a", "HEALTHY"], ["b", "TAMPER_DETECTED"], ["c", "HEALTHY"]]);
    expect(alerts.alerts.map((a) => a.streamId)).toEqual(["b"]);
  });
});
