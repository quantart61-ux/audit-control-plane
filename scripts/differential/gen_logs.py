"""Write valid audit_v2 logs with Tier 1's own writer, then damage some of them.
Usage: gen_logs.py TIER1_DIR SEED COUNT > corpus.hex   (one log per line, hex-encoded)."""
import os, random, sys, tempfile
sys.path.insert(0, sys.argv[1])
from governance import audit

rng = random.Random(int(sys.argv[2]))
N = int(sys.argv[3])
STR = ["", "a", "NaN", "é", "😀", " ", "x" * 50, "$nf", "entry_hash"]


def event(d=0):
    r = rng.random()
    if d > 2 or r < 0.5:
        return rng.choice([0, -1, 2**63 - 1, -(2**63), 2**53 + 1, 1.5, -0.0, 5e-324, 1e308,
                           float("nan"), float("inf"), float("-inf"), True, None] + STR)
    if r < 0.75:
        return [event(d + 1) for _ in range(rng.randint(0, 3))]
    return {rng.choice(["a", "b", "kind", "entry_hash", "é", "v"]) + str(i): event(d + 1) for i in range(rng.randint(0, 3))}


def damage(b: bytes) -> bytes:
    lines = b.split(b"\n")[:-1]
    x = bytearray(b)
    r = rng.random()
    if r < 0.2 and x: x[rng.randrange(len(x))] = rng.randrange(256)
    elif r < 0.3 and x: del x[rng.randrange(len(x))]
    elif r < 0.4: x.insert(rng.randrange(len(x) + 1), rng.choice(b'\r\n{}",:0'))
    elif r < 0.5 and x: x = x[: rng.randrange(len(x))]
    elif r < 0.6 and len(lines) > 1:
        i, j = rng.sample(range(len(lines)), 2); lines[i], lines[j] = lines[j], lines[i]
        x = bytearray(b"\n".join(lines) + b"\n")
    elif r < 0.7 and lines:
        i = rng.randrange(len(lines)); lines.insert(i, lines[i]); x = bytearray(b"\n".join(lines) + b"\n")
    elif r < 0.8 and lines:
        del lines[rng.randrange(len(lines))]; x = bytearray(b"\n".join(lines) + (b"\n" if lines else b""))
    return bytes(x)


EDITS = [(b'"v":2', b'"v":3'), (b'"v":2', b'"v":true'), (b'"v":2', b'"v":2.0'), (b'"seq_id":', b'"seq_id":1'),
         (b'"kind":', b'"kind":1,"kind":'), (b'"event":{', b'"event":{"$x":1,'), (b'"event":{', b'"event":{"a":1e999,'),
         (b'"event":{', b'"event":{"a":9223372036854775808,'), (b'"event":{', b'"event":{"a":NaN,'),
         (b'"event":{', b'"event":{"a":{"$nf":"nan"},'), (b'"monotonic_ns":', b'"monotonic_ns":-'),
         (b'"monotonic_ns":', b'"monotonic_ns":0.'), (b'"prev_hash":"', b'"prev_hash":"f'), (b'"event":{', b'"entry_hash":"x","event":{'),
         (b'"event":{', b'"event":{"a":"\xff",'), (b'"event":{', b'"event":{"a":[[[[1]]]],')]


def reforge(b: bytes) -> bytes:
    """Edit one line, then recompute every entry_hash so the damage gets past the hash check."""
    lines = b.split(b"\n")[:-1]
    if not lines:
        return b
    i = rng.randrange(len(lines))
    old, new = rng.choice(EDITS)
    if new == b'"event":{"a":"\\xff",':
        new = b'"event":{"a":"\xff",'
    lines[i] = lines[i].replace(old, new, 1)
    prev, out = audit.GENESIS, []
    for ln in lines:
        k = ln.rfind(b',"entry_hash":"')
        if k < 0:
            out.append(ln); continue
        body = ln[:k] + b"}"
        h = audit._hash_bytes(prev, body)
        out.append(ln[:k] + b',"entry_hash":"' + h.encode() + b'"}')
        prev = h
    return b"\n".join(out) + b"\n"


with tempfile.TemporaryDirectory() as d:
    for k in range(N):
        p = os.path.join(d, f"{k}.jsonl")
        for _ in range(rng.randint(0, 6)):
            audit.append(p, {"kind": rng.choice(["RUN", "HUMAN_ACK", "X"]), "v": event()})
        data = open(p, "rb").read() if os.path.exists(p) else b""
        r = rng.random()
        print((damage(data) if r < 0.4 else reforge(data) if r < 0.8 else data).hex())
