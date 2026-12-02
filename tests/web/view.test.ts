// Dashboard display rules (SPEC 5.4): a NonFinite marker and the string "NaN" must look different,
// int64 values stay exact, and the ledger notice is the exact text the SPEC asks for.
import { describe, expect, it } from "vitest";
import { describeValue, NOT_UNLOCKED_NOTICE, shortHash, stateTone } from "../../apps/web/lib/view.ts";

describe("describeValue", () => {
  it("NonFinite marker vs the string NaN", () => {
    expect(describeValue({ $nf: "NaN" })).toEqual([{ kind: "nonfinite", text: "NaN" }]);
    expect(describeValue("NaN")).toEqual([{ kind: "string", text: '"NaN"' }]);
  });
  it("int64 stays exact; floats and literals as JSON", () => {
    expect(describeValue({ $int: "9223372036854775807" })).toEqual([{ kind: "int", text: "9223372036854775807" }]);
    expect(describeValue(1.5)).toEqual([{ kind: "plain", text: "1.5" }]);
    expect(describeValue(null)).toEqual([{ kind: "plain", text: "null" }]);
  });
  it("a float never looks like an int: 95.0, -0.0, 1e+308 (ints come as {$int})", () => {
    expect(describeValue(95)).toEqual([{ kind: "plain", text: "95.0" }]);
    expect(describeValue(-0)).toEqual([{ kind: "plain", text: "-0.0" }]);
    expect(describeValue(1e308)).toEqual([{ kind: "plain", text: "1e+308" }]);
    expect(describeValue(5e-324)).toEqual([{ kind: "plain", text: "5e-324" }]);
  });
  it("objects and arrays are flattened into key paths", () => {
    expect(describeValue({ a: { $nf: "-Inf" }, b: ["x", { $int: "1" }] })).toEqual([
      { kind: "nonfinite", text: "-Inf", path: "a" },
      { kind: "string", text: '"x"', path: "b[0]" },
      { kind: "int", text: "1", path: "b[1]" },
    ]);
  });
});

describe("labels", () => {
  it("state tones", () => {
    expect(stateTone("NORMAL")).toBe("ok");
    expect(stateTone("DEGRADED")).toBe("warn");
    expect(stateTone("TRIPPED")).toBe("bad");
    expect(stateTone("RECOVERY_PENDING")).toBe("warn");
    expect(stateTone("HEALTHY")).toBe("ok");
    expect(stateTone("TAMPER_DETECTED")).toBe("bad");
    expect(stateTone("UNCHECKED")).toBe("muted");
  });
  it("short hash and the notice", () => {
    expect(shortHash("a".repeat(64))).toBe("aaaaaaaa…aaaa");
    expect(NOT_UNLOCKED_NOTICE).toContain("Approval Ledger Only");
    expect(NOT_UNLOCKED_NOTICE).toContain("does NOT unlock the Tier 1 circuit breaker");
    expect(NOT_UNLOCKED_NOTICE).toContain("risk_cli ack");
  });
});
