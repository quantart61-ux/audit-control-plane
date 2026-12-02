// Pure display rules for the dashboard (tested in tests/web/view.test.ts).
export const NOT_UNLOCKED_NOTICE =
  "Approval Ledger Only — Approving here does NOT unlock the Tier 1 circuit breaker. Run `risk_cli ack` manually on Tier 1 and ingest the resulting log batch.";

export type Token = { kind: "nonfinite" | "string" | "int" | "plain"; text: string; path?: string };

function isTag(v: unknown, key: "$nf" | "$int"): v is Record<string, string> {
  return typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).length === 1 && typeof (v as Record<string, unknown>)[key] === "string";
}

/** Flatten an event value (API encoding: {"$nf":...} non-finite, {"$int":"..."} int64) into tokens. */
export function describeValue(v: unknown, path?: string): Token[] {
  const at = (t: Omit<Token, "path">): Token[] => [path === undefined ? t : { ...t, path }];
  if (isTag(v, "$nf")) return at({ kind: "nonfinite", text: v["$nf"] as string });
  if (isTag(v, "$int")) return at({ kind: "int", text: v["$int"] as string });
  if (typeof v === "string") return at({ kind: "string", text: JSON.stringify(v) });
  if (Array.isArray(v)) return v.flatMap((x, i) => describeValue(x, `${path ?? ""}[${i}]`));
  if (typeof v === "object" && v !== null) {
    return Object.entries(v).flatMap(([k, x]) => describeValue(x, path === undefined ? k : `${path}.${k}`));
  }
  if (typeof v === "number") {
    // every JSON number reaching here is a float (int64 arrives as {"$int"}): never show it as an int
    const text = Object.is(v, -0) ? "-0.0" : Number.isInteger(v) && Math.abs(v) < 1e21 ? `${v}.0` : String(v);
    return at({ kind: "plain", text });
  }
  return at({ kind: "plain", text: JSON.stringify(v) });
}

export type Tone = "ok" | "warn" | "bad" | "muted";
export function stateTone(s: string): Tone {
  if (s === "NORMAL" || s === "HEALTHY") return "ok";
  if (s === "DEGRADED" || s === "RECOVERY_PENDING") return "warn";
  if (s === "TRIPPED" || s === "TAMPER_DETECTED") return "bad";
  return "muted";
}

export const shortHash = (h: string) => `${h.slice(0, 8)}…${h.slice(-4)}`;
