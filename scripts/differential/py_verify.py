"""Run Tier 1's verify_chain (or parse_body for --bodies) on each hex line of a corpus.
Prints `OK <n>` or `ERR <CODE> <line>` with Tier 2's code names."""
import os, sys, tempfile, struct
sys.path.insert(0, sys.argv[1])
from governance import audit

BODY = [("duplicate key", "DUPLICATE_KEY"), ("non-standard constant", "INVALID_LITERAL"),
        ("float out of range", "FLOAT_OVERFLOW"), ("body is not an object", "INVALID_ROOT_TYPE"),
        ("entry_hash key inside body", "EMBEDDED_ENTRY_HASH"), ("64-bit", "INT64_OUT_OF_RANGE"),
        ("`$` key", "FORBIDDEN_DOLLAR_KEY"), ("codec can't decode", "INVALID_UTF8"),
        ("recursion", "NESTING_TOO_DEEP")]
LINE = [("torn line", "TORN_LINE"), ("0x0D", "CRLF_REJECTED"), ("more than one 0x0A", "EXTRA_NEWLINE"),
        ("no entry_hash suffix", "MISSING_SUFFIX"), ("entry_hash mismatch", "HASH_MISMATCH"),
        ("v is not 2", "UNSUPPORTED_VERSION"), ("seq_id gap", "SEQ_MISMATCH"), ("prev_hash mismatch", "PREV_HASH_MISMATCH")]


def body_code(msg):
    return next((c for k, c in BODY if k in msg), "INVALID_JSON")


def norm(v, root=False):
    if v is None: return "null"
    if v is True: return "true"
    if v is False: return "false"
    if isinstance(v, int): return "i" + str(v)
    if isinstance(v, float): return "f" + struct.pack(">d", v).hex()
    if isinstance(v, str): return "s" + v.encode("utf-16-be", "surrogatepass").hex()
    if isinstance(v, list): return "[" + ",".join(norm(x) for x in v) + "]"
    if list(v) == ["$nf"] and not root: return "NF" + v["$nf"]
    return "{" + ",".join(norm(k) + ":" + norm(x) for k, x in v.items()) + "}"


bodies = "--bodies" in sys.argv
with tempfile.TemporaryDirectory() as d:
    p = os.path.join(d, "log.jsonl")
    for line in open(sys.argv[2]):
        b = bytes.fromhex(line.strip())
        if bodies:
            try:
                v = audit.parse_body(b); audit._check_body_values(v); print("OK " + norm(v, True))
            except UnicodeDecodeError: print("ERR INVALID_UTF8")
            except RecursionError: print("ERR NESTING_TOO_DEEP")
            except ValueError as e: print("ERR " + body_code(str(e)))
            continue
        open(p, "wb").write(b)
        ok, msg = audit.verify_chain(p)
        if ok:
            print("OK " + msg.split()[1]); continue
        n, rest = msg.split(": ", 1)
        code = body_code(rest) if rest.startswith("invalid body") else next(c for k, c in LINE if k in rest)
        print(f"ERR {code} {n.split()[1]}")
