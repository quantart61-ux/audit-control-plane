// Audit log v2 line framing on raw bytes, in the same order as Tier 1 (paranoid-audit-infra
// governance/audit.py split_line): final 0x0A, then 0x0D, then a second 0x0A, then the suffix.
import { domainError, err, ok, type DomainError, type Result } from "../errors/result.ts";

const LF = 0x0a;
const CR = 0x0d;
const PREFIX = ',"entry_hash":"'; // then 64 lowercase hex, then '"}' at the very end

/** Split a stream into lines; each keeps its 0x0A. A final chunk without 0x0A is a line too
 *  (splitLine then reports it as TORN_LINE). 0x0D is not a separator. */
export function splitLines(stream: Uint8Array): Result<Uint8Array[], never> {
  const lines: Uint8Array[] = [];
  let start = 0;
  for (let i = 0; i < stream.length; i++) {
    if (stream[i] === LF) {
      lines.push(stream.subarray(start, i + 1));
      start = i + 1;
    }
  }
  if (start < stream.length) lines.push(stream.subarray(start));
  return ok(lines);
}

export interface SplitLine {
  readonly body: Uint8Array; // bytes before the suffix, plus a closing '}'
  readonly entryHash: string;
}

const isHex = (c: number) => (c >= 0x30 && c <= 0x39) || (c >= 0x61 && c <= 0x66);

export function splitLine(line: Uint8Array): Result<SplitLine, DomainError> {
  if (line.length === 0 || line[line.length - 1] !== LF) return err(domainError("TORN_LINE", "no 0x0A at end"));
  if (line.includes(CR)) return err(domainError("CRLF_REJECTED", "0x0D byte in line"));
  const core = line.subarray(0, line.length - 1);
  if (core.includes(LF)) return err(domainError("EXTRA_NEWLINE", "more than one 0x0A in line"));
  const suffixLen = PREFIX.length + 64 + 2;
  const at = core.length - suffixLen;
  let match = at >= 0 && core[core.length - 2] === 0x22 && core[core.length - 1] === 0x7d;
  for (let i = 0; match && i < PREFIX.length; i++) match = core[at + i] === PREFIX.charCodeAt(i);
  for (let i = 0; match && i < 64; i++) match = isHex(core[at + PREFIX.length + i] ?? 0);
  if (!match) return err(domainError("MISSING_SUFFIX", "no entry_hash suffix at end of line"));
  const body = new Uint8Array(at + 1);
  body.set(core.subarray(0, at));
  body[at] = 0x7d;
  let hash = "";
  for (let i = 0; i < 64; i++) hash += String.fromCharCode(core[at + PREFIX.length + i] ?? 0);
  return ok({ body, entryHash: hash });
}
