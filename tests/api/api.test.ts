// HTTP contract (SPEC 5.2) through fastify.inject, with the in-memory repository.
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "@acp/api/app";
import { MemoryAlerts, MemoryRepo } from "../application/memory-repo.ts";

const sha = (cs: readonly Uint8Array[]) => { const h = createHash("sha256"); for (const c of cs) h.update(c); return h.digest("hex"); };
const hex = (prev: string, body: string) => createHash("sha256").update(prev, "ascii").update(body).digest("hex");
function lines(events: string[]): string[] {
  let prev = "0".repeat(64);
  return events.map((ev, i) => {
    const body = `{"event":${ev},"monotonic_ns":${9007199254740993n + BigInt(i)},"prev_hash":"${prev}","seq_id":${i},"v":2}`;
    prev = hex(prev, body);
    return `${body.slice(0, -1)},"entry_hash":"${prev}"}\n`;
  });
}
const RUN = (s: string) => `{"kind":"RUN","state":"${s}"}`;
const L = lines([`{"kind":"X","v":{"$nf":"NaN"}}`, `{"kind":"X","v":"NaN","big":9223372036854775807}`,
  `{"kind":"NON_FINITE","from":"NORMAL","to":"TRIPPED"}`, RUN("TRIPPED")]);

let repo: MemoryRepo, app: Awaited<ReturnType<typeof buildApp>>;
beforeEach(async () => {
  repo = new MemoryRepo();
  let n = 0;
  app = await buildApp({ repo, alerts: new MemoryAlerts(), sha, clock: { now: () => "2026-12-02T08:00:00.000Z" },
    ids: { newId: () => `ap-${++n}` }, ping: async () => true, maxBodyBytes: 1 << 20 });
});
const post = (url: string, payload: string | object, type = "application/x-ndjson") =>
  app.inject({ method: "POST", url, payload: typeof payload === "string" ? payload : JSON.stringify(payload), headers: { "content-type": type } });

describe("POST /v1/streams/:id/ingest", () => {
  it("201 with the new head; 64-bit values as strings", async () => {
    const r = await post("/v1/streams/s1/ingest", L.slice(0, 2).join(""));
    expect(r.statusCode).toBe(201);
    expect(r.json()).toEqual({ ingested: 2, skipped: 0, headSeqId: "1", headHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      breakerState: "NORMAL", warnings: [] });
  });
  it("the body is taken as raw bytes, never as JSON: a CRLF line is refused with its code", async () => {
    const r = await post("/v1/streams/s1/ingest", L[0]!.replace("\n", "\r\n"));
    expect([r.statusCode, r.json()]).toEqual([422, { error: "VERIFY_FAILED", code: "CRLF_REJECTED", line: 1, detail: expect.any(String) }]);
  });
  it("409 on a byte conflict", async () => {
    await post("/v1/streams/s1/ingest", L.slice(0, 2).join(""));
    const forged = lines([`{"kind":"X","v":{"$nf":"NaN"}}`, `{"kind":"X","v":"NaN","big":1}`]);
    const r = await post("/v1/streams/s1/ingest", forged.join(""));
    expect([r.statusCode, r.json().error, r.json().seqId]).toEqual([409, "CONFLICT_TAMPER", "1"]);
  });
  it("415 for another content type, 413 above the body limit", async () => {
    expect((await post("/v1/streams/s1/ingest", L[0]!, "application/json")).statusCode).toBe(415);
    expect((await post("/v1/streams/s1/ingest", "x".repeat((1 << 20) + 1))).statusCode).toBe(413);
  });
  it("a new stream can name its parent (REBASELINE)", async () => {
    await post("/v1/streams/old/ingest", L[0]!);
    const r = await post("/v1/streams/new/ingest?parent=old", lines([`{"kind":"REBASELINE","by":"o"}`]).join(""));
    expect(r.statusCode).toBe(201);
    expect((await app.inject("/v1/streams/new/status")).json().parentStreamId).toBe("old");
  });
  it("400 for a stream id outside [A-Za-z0-9._-]{1,128}", async () => {
    expect((await post("/v1/streams/a%20b/ingest", L[0]!)).statusCode).toBe(400);
  });
});

describe("GET status and entries", () => {
  it("404 for an unknown stream", async () => {
    expect((await app.inject("/v1/streams/none/status")).statusCode).toBe(404);
  });
  it("status: breaker, head, integrity, approvals", async () => {
    await post("/v1/streams/s1/ingest", L.join(""));
    await post("/v1/streams/s1/approvals", { operatorId: "alice", reason: "checked" }, "application/json");
    expect((await app.inject("/v1/streams/s1/status")).json()).toMatchObject({ streamId: "s1", breakerState: "TRIPPED",
      trippedSeqId: "2", headSeqId: "3", integrity: "UNCHECKED", approvals: [{ operatorId: "alice", trippedSeqId: "2" }] });
  });
  it("entries: paginated; NonFinite and the string \"NaN\" stay distinct; int64 exact", async () => {
    await post("/v1/streams/s1/ingest", L.join(""));
    const r = (await app.inject("/v1/streams/s1/entries?afterSeq=-1&limit=2")).json();
    expect(r.entries.map((e: { seqId: string }) => e.seqId)).toEqual(["0", "1"]);
    expect(r.entries[0].event.v).toEqual({ $nf: "NaN" });
    expect(r.entries[1].event.v).toBe("NaN");
    expect(r.entries[1].event.big).toEqual({ $int: "9223372036854775807" });
    expect(r.nextAfterSeq).toBe("1");
    const r2 = (await app.inject("/v1/streams/s1/entries?afterSeq=1&limit=10")).json();
    expect([r2.entries.length, r2.nextAfterSeq]).toEqual([2, null]);
  });
  it("400 for a bad limit", async () => {
    expect((await app.inject("/v1/streams/s1/entries?limit=0")).statusCode).toBe(400);
    expect((await app.inject("/v1/streams/s1/entries?limit=abc")).statusCode).toBe(400);
  });
});

describe("POST approvals (ledger only)", () => {
  it("201 when TRIPPED, with the Tier 1 command and the notice that nothing is unlocked", async () => {
    await post("/v1/streams/s1/ingest", L.join(""));
    const r = await post("/v1/streams/s1/approvals", { operatorId: "alice", reason: "checked" }, "application/json");
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ approval: { id: "ap-1", trippedSeqId: "2" }, tier1Command: expect.stringContaining("risk_cli ack"),
      notice: expect.stringContaining("does NOT unlock") });
    expect((await app.inject("/v1/streams/s1/status")).json().breakerState).toBe("TRIPPED");
  });
  it("409 when not TRIPPED, 400 on a bad body, 404 for an unknown stream", async () => {
    await post("/v1/streams/s1/ingest", L.slice(0, 1).join(""));
    expect((await post("/v1/streams/s1/approvals", { operatorId: "a", reason: "b" }, "application/json")).statusCode).toBe(409);
    expect((await post("/v1/streams/s1/approvals", { operatorId: "a" }, "application/json")).statusCode).toBe(400);
    expect((await post("/v1/streams/s1/approvals", { operatorId: "a", reason: "b", extra: 1 }, "application/json")).statusCode).toBe(400);
    expect((await post("/v1/streams/zz/approvals", { operatorId: "a", reason: "b" }, "application/json")).statusCode).toBe(404);
  });
});

describe("GET /v1/streams", () => {
  it("lists streams with breaker state and integrity, sorted by id", async () => {
    await post("/v1/streams/b/ingest", L.join(""));
    await post("/v1/streams/a/ingest", L.slice(0, 1).join(""));
    expect((await app.inject("/v1/streams")).json()).toEqual({ streams: [
      { streamId: "a", breakerState: "NORMAL", integrity: "UNCHECKED", headSeqId: "0", parentStreamId: null },
      { streamId: "b", breakerState: "TRIPPED", integrity: "UNCHECKED", headSeqId: "3", parentStreamId: null },
    ] });
  });
});

describe("GET /health", () => {
  it("200 when the database answers", async () => {
    expect((await app.inject("/health")).json()).toEqual({ status: "ok", database: "ok" });
  });
});
