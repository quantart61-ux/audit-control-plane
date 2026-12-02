// Same output format as py_verify.py, from Tier 2's domain. Usage: node ts_verify.mjs CORPUS [--bodies]
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
const d = await import(new URL("../../packages/domain/src/index.ts", import.meta.url));
const sha = (cs) => { const h = createHash("sha256"); for (const c of cs) h.update(c); return h.digest("hex"); };
const hex16 = (s) => { let o = ""; for (let i = 0; i < s.length; i++) o += s.charCodeAt(i).toString(16).padStart(4, "0"); return o; };
const f64 = (x) => { const v = new DataView(new ArrayBuffer(8)); v.setFloat64(0, x); return v.getBigUint64(0).toString(16).padStart(16, "0"); };
const norm = (v) => v === null ? "null" : v === true ? "true" : v === false ? "false"
  : typeof v === "bigint" ? "i" + v : typeof v === "number" ? "f" + f64(v) : typeof v === "string" ? "s" + hex16(v)
  : v instanceof d.NonFinite ? "NF" + v.kind : Array.isArray(v) ? "[" + v.map(norm).join(",") + "]"
  : "{" + [...v].map(([k, x]) => norm(k) + ":" + norm(x)).join(",") + "}";
const bodies = process.argv.includes("--bodies");
const lines = readFileSync(process.argv[2], "utf8").split("\n");
if (lines.at(-1) === "") lines.pop();
const out = lines.map((h) => {
  const b = new Uint8Array(Buffer.from(h, "hex"));
  if (bodies) { const r = d.parseBody(b); return r.ok ? "OK " + norm(r.value) : "ERR " + r.error.code; }
  const r = d.verifyChain(b, sha);
  return r.ok ? `OK ${r.value.entries.length}` : `ERR ${r.error.code} ${r.error.line}`;
});
process.stdout.write(out.join("\n") + "\n");
