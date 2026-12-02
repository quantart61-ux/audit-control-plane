"""Compare py_verify and ts_verify outputs line by line. Exact match required, with ONE allowed
difference: owner decision 1 makes Tier 2 reject a non-integer monotonic_ns (MONOTONIC_NOT_INT at
line k), which Tier 1 does not check; allowed only if Tier 1 accepted or failed at a LATER line."""
import sys
py, ts = open(sys.argv[1]).read().splitlines(), open(sys.argv[2]).read().splitlines()
if len(py) != len(ts):
    print(f"length differs: {len(py)} vs {len(ts)}"); sys.exit(1)
same = allowed = bad = 0
for i, (p, t) in enumerate(zip(py, ts), 1):
    if p == t:
        same += 1; continue
    tp = t.split()
    pp = p.split()
    if tp[:2] == ["ERR", "MONOTONIC_NOT_INT"] and (pp[0] == "OK" or int(pp[2]) > int(tp[2])):
        allowed += 1; continue
    bad += 1
    if bad <= 5: print(f"  case {i}: tier1 [{p[:70]}] tier2 [{t[:70]}]")
print(f"same={same} allowed_monotonic={allowed} mismatches={bad}")
sys.exit(1 if bad else 0)
