// HashChainVerifier: port of Tier 1 verify_chain (paranoid-audit-infra governance/audit.py), same
// per-line order: framing, hash (on raw bytes, before parsing), body, v == 2, seq_id, prev_hash.
// Owner decision 1: monotonic_ns must be an integer, but going down (reboot) is only a warning.
// Independent of the breaker (owner decision 4): it checks the log format and the chain only.
import { domainError, err, ok, type DomainErrorCode, type Result } from "../errors/result.ts";
import { parseBody, type JsonObject } from "../parser/json.ts";
import { splitLine, splitLines } from "./framing.ts";
import { GENESIS, entryHash, type Sha256HexFn } from "./hash.ts";

export interface VerifiedEntry {
  readonly line: number;
  readonly seqId: bigint;
  readonly prevHash: string;
  readonly entryHash: string;
  readonly monotonicNs: bigint;
  readonly record: JsonObject;
  readonly raw: Uint8Array; // the exact line bytes, including the final 0x0A
}

export interface ChainWarning {
  readonly code: "MONOTONIC_RESET";
  readonly line: number;
  readonly detail: string;
}

export interface VerifiedChain {
  readonly entries: readonly VerifiedEntry[];
  readonly headSeqId: bigint; // -1 when empty
  readonly headHash: string;
  readonly warnings: readonly ChainWarning[];
}

export interface ChainError {
  readonly code: DomainErrorCode;
  readonly line: number; // 0 for an error about the whole stream (HEAD_MISMATCH)
  readonly detail: string;
}

export interface ChainStart {
  readonly prevHash: string;
  readonly nextSeqId: bigint;
  readonly lastMonotonicNs?: bigint;
}

const GENESIS_START: ChainStart = { prevHash: GENESIS, nextSeqId: 0n };

const fail = (code: DomainErrorCode, line: number, detail: string): Result<never, ChainError> =>
  err({ ...domainError(code, detail), line });

export function verifyChain(
  stream: Uint8Array,
  sha: Sha256HexFn,
  start: ChainStart = GENESIS_START,
  expectHead?: string,
): Result<VerifiedChain, ChainError> {
  let prev = start.prevHash;
  let expected = start.nextSeqId;
  let lastMono = start.lastMonotonicNs;
  const entries: VerifiedEntry[] = [];
  const warnings: ChainWarning[] = [];
  const lines = splitLines(stream);
  if (!lines.ok) return fail("TORN_LINE", 0, "unreachable");
  let n = 0;
  for (const raw of lines.value) {
    n++;
    const split = splitLine(raw);
    if (!split.ok) return fail(split.error.code, n, split.error.detail);
    if (entryHash(sha, prev, split.value.body) !== split.value.entryHash) {
      return fail("HASH_MISMATCH", n, "entry_hash mismatch (or prev_hash mismatch)");
    }
    const parsed = parseBody(split.value.body);
    if (!parsed.ok) return fail(parsed.error.code, n, `invalid body: ${parsed.error.detail}`);
    const rec = parsed.value;
    if (rec.get("v") !== 2n) return fail("UNSUPPORTED_VERSION", n, "v is not 2");
    const seq = rec.get("seq_id");
    if (seq !== expected) return fail("SEQ_MISMATCH", n, "seq_id gap or reorder");
    if (rec.get("prev_hash") !== prev) return fail("PREV_HASH_MISMATCH", n, "prev_hash mismatch");
    const mono = rec.get("monotonic_ns");
    if (typeof mono !== "bigint") return fail("MONOTONIC_NOT_INT", n, "monotonic_ns is not an integer");
    if (lastMono !== undefined && mono < lastMono) {
      warnings.push({ code: "MONOTONIC_RESET", line: n, detail: `monotonic_ns went from ${lastMono} to ${mono}` });
    }
    entries.push({ line: n, seqId: expected, prevHash: prev, entryHash: split.value.entryHash, monotonicNs: mono, record: rec, raw });
    lastMono = mono;
    prev = split.value.entryHash;
    expected++;
  }
  if (expectHead !== undefined && prev !== expectHead) {
    return fail("HEAD_MISMATCH", 0, "head mismatch (tail truncated or log replaced)");
  }
  return ok({ entries, headSeqId: expected - 1n, headHash: prev, warnings });
}
