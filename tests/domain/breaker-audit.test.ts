// Owner decision 4: the breaker state is READ from what Tier 1 logged (from/to of transition
// records, state of RUN records); Tier 2 only audits that each step is one Tier 1's step() can make.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { auditBreaker, verifyChain, type Sha256HexFn } from "../../packages/domain/src/index.ts";

const sha: Sha256HexFn = (cs) => { const h = createHash("sha256"); for (const c of cs) h.update(c); return h.digest("hex"); };
const hex = (prev: string, body: string) => createHash("sha256").update(prev, "ascii").update(body).digest("hex");

function log(events: string[]) {
  let prev = "0".repeat(64), out = "";
  events.forEach((ev, i) => {
    const body = `{"event":${ev},"monotonic_ns":${i},"prev_hash":"${prev}","seq_id":${i},"v":2}`;
    const h = hex(prev, body);
    out += `${body.slice(0, -1)},"entry_hash":"${h}"}\n`;
    prev = h;
  });
  const r = verifyChain(new Uint8Array(Buffer.from(out)), sha);
  if (!r.ok) throw new Error(r.error.code);
  return r.value.entries;
}
const t = (kind: string, from: string, to: string) => `{"kind":"${kind}","from":"${from}","to":"${to}"}`;
const run = (state: string) => `{"kind":"RUN","state":"${state}"}`;
const audit = (events: string[]) => {
  const r = auditBreaker(log(events));
  return r.ok ? `OK ${r.value.state}` : `${r.error.code}@${r.error.line}`;
};

describe("legal paths (as Tier 1 writes them)", () => {
  it("golden fixture tripped_ack_normal", () => {
    const raw = readFileSync(join(import.meta.dirname, "..", "..", "fixtures", "audit_v2", "tripped_ack_normal.jsonl"));
    const v = verifyChain(new Uint8Array(raw), sha);
    expect(v.ok && auditBreaker(v.value.entries)).toEqual({ ok: true, value: { state: "NORMAL", transitions: 3, trippedSeqId: 0n } });
  });
  it("degrade and recover", () =>
    expect(audit([run("NORMAL"), t("SOFT_SLOW", "NORMAL", "DEGRADED"), run("DEGRADED"), t("OK", "DEGRADED", "NORMAL"), run("NORMAL")])).toBe("OK NORMAL"));
  it("every hard fault trips from any state, and again while tripped", () => {
    for (const k of ["HARD_DEADLINE", "NON_FINITE", "INVARIANT_BREACH", "ABI_MISMATCH", "AUDIT_WRITE_FAILED"]) {
      expect(audit([t(k, "NORMAL", "TRIPPED"), t(k, "TRIPPED", "TRIPPED")])).toBe("OK TRIPPED");
    }
  });
  it("slow while recovering trips", () =>
    expect(audit([t("NON_FINITE", "NORMAL", "TRIPPED"), t("HUMAN_ACK", "TRIPPED", "RECOVERY_PENDING"), t("SOFT_SLOW", "RECOVERY_PENDING", "TRIPPED")])).toBe("OK TRIPPED"));
  it("a silent move to TRIPPED (failed write, lost STATE) is allowed: fail-closed", () =>
    expect(audit([run("NORMAL"), `{"kind":"STATE_MISSING","reason":"x"}`, run("TRIPPED"), t("HUMAN_ACK", "TRIPPED", "RECOVERY_PENDING")])).toBe("OK RECOVERY_PENDING"));
  it("a back-filled AUDIT_WRITE_FAILED means TRIPPED", () =>
    expect(audit([run("NORMAL"), `{"kind":"AUDIT_WRITE_FAILED","backfill":true,"reason":"x"}`, t("HUMAN_ACK", "TRIPPED", "RECOVERY_PENDING")])).toBe("OK RECOVERY_PENDING"));
  it("a rebaselined log starts TRIPPED", () =>
    expect(audit([`{"kind":"REBASELINE","by":"o"}`, t("HUMAN_ACK", "TRIPPED", "RECOVERY_PENDING")])).toBe("OK RECOVERY_PENDING"));
  it("OK may degrade NORMAL (Tier 1 step() with a loaded window of slow results)", () =>
    expect(audit([t("OK", "NORMAL", "DEGRADED")])).toBe("OK DEGRADED"));
  it("the state ends TRIPPED after a back-fill or a REBASELINE record", () => {
    expect(audit([run("NORMAL"), `{"kind":"AUDIT_WRITE_FAILED","backfill":true,"reason":"x"}`])).toBe("OK TRIPPED");
    expect(audit([`{"kind":"REBASELINE","by":"o"}`])).toBe("OK TRIPPED");
  });
  it("records that are not breaker events are ignored", () =>
    expect(audit([`{"kind":"ANCHOR_PUSH_FAILED"}`, `{"kind":"X","from":1}`])).toBe("OK NORMAL"));
});

describe("illegal steps -> INVALID_BREAKER_TRANSITION", () => {
  it.each([
    ["TRIPPED -> NORMAL directly", [t("NON_FINITE", "NORMAL", "TRIPPED"), t("OK", "TRIPPED", "NORMAL")], 2],
    ["HUMAN_ACK from NORMAL", [t("HUMAN_ACK", "NORMAL", "RECOVERY_PENDING")], 1],
    ["TRIPPED -> RECOVERY_PENDING without HUMAN_ACK", [t("NON_FINITE", "NORMAL", "TRIPPED"), t("OK", "TRIPPED", "RECOVERY_PENDING")], 2],
    ["hard fault not tripping", [t("NON_FINITE", "NORMAL", "DEGRADED")], 1],
    ["OK from DEGRADED staying DEGRADED is never logged", [t("SOFT_SLOW", "NORMAL", "DEGRADED"), t("OK", "DEGRADED", "DEGRADED")], 2],
    ["SOFT_SLOW from DEGRADED to NORMAL", [t("SOFT_SLOW", "NORMAL", "DEGRADED"), t("SOFT_SLOW", "DEGRADED", "NORMAL")], 2],
    ["a logged non-change (only hard faults are logged without a change)", [t("OK", "NORMAL", "NORMAL")], 1],
    ["unknown state name", [t("NON_FINITE", "NORMAL", "LOCKED")], 1],
    ["state rises with no record (from TRIPPED, then a step from NORMAL)", [t("NON_FINITE", "NORMAL", "TRIPPED"), t("SOFT_SLOW", "NORMAL", "DEGRADED")], 2],
    ["RUN shows a less restrictive state than logged", [t("NON_FINITE", "NORMAL", "TRIPPED"), run("NORMAL")], 2],
    ["RUN with an unknown state", [run("OPEN")], 1],
    ["after a back-filled write failure, a step from NORMAL (no ack) is a silent unlock",
      [run("NORMAL"), `{"kind":"AUDIT_WRITE_FAILED","backfill":true,"reason":"x"}`, t("SOFT_SLOW", "NORMAL", "DEGRADED")], 3],
    ["after REBASELINE, a RUN at NORMAL with no ack is a silent unlock", [`{"kind":"REBASELINE","by":"o"}`, run("NORMAL")], 2],
  ])("%s", (_n, events, line) => expect(audit(events as string[])).toBe(`INVALID_BREAKER_TRANSITION@${line}`));
});
