// table      : every (kind, from, to) for which Tier 2 accepts one transition record at `from`.
// logs FILE  : verify and audit each hex log; print `OK <state>` or `ERR <code> <line>`.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
const d = await import(new URL("../../packages/domain/src/index.ts", import.meta.url));
const sha = (cs) => { const h = createHash("sha256"); for (const c of cs) h.update(c); return h.digest("hex"); };
const S = ["NORMAL", "DEGRADED", "TRIPPED", "RECOVERY_PENDING"];
const K = ["OK", "SOFT_SLOW", "HARD_DEADLINE", "NON_FINITE", "INVARIANT_BREACH", "ABI_MISMATCH", "AUDIT_WRITE_FAILED", "HUMAN_ACK"];
if (process.argv[2] === "table") {
  const out = [];
  for (const k of K) for (const f of S) for (const t of S) {
    const ev = new Map([["kind", k], ["from", f], ["to", t]]);
    if (d.auditBreaker([{ line: 1, seqId: 0n, record: new Map([["event", ev]]) }], f).ok) out.push(`${k} ${f} ${t}`);
  }
  console.log(out.sort().join("\n"));
} else {
  const lines = readFileSync(process.argv[3], "utf8").split("\n").filter(Boolean);
  console.log(lines.map((l) => {
    const h = l.split(" ")[0];
    const v = d.verifyChain(new Uint8Array(h === "-" ? [] : Buffer.from(h, "hex")), sha);
    if (!v.ok) return `CHAIN ${v.error.code} ${v.error.line}`;
    const r = d.auditBreaker(v.value.entries);
    return r.ok ? `OK ${r.value.state}` : `ERR ${r.error.code} ${r.error.line}`;
  }).join("\n"));
}
