"""Ground truth for Tier 2's breaker auditor, from Tier 1's real code.
  table TIER1        -> every (kind, from, to) that Tier 1's step() can LOG, by exhaustive search
                        over the hidden state (recent window x clean streak). Engine._apply logs a
                        step only if the state changes or the kind is a hard fault.
  logs TIER1 SEED N  -> hex logs written by Tier 1's real Engine (_apply, record, acknowledge) with
                        random kinds and random write failures, plus RUN records as risk_cli writes
                        them; one per line, followed by the engine's final state."""
import itertools, os, random, sys, tempfile
sys.path.insert(0, sys.argv[2])
from governance import audit, engine
from governance.breaker import BreakerState, Config, HARD_FAULTS, Kind, State, step

if sys.argv[1] == "table":
    cfg = Config()
    out = set()
    for st in State:
        for n in range(cfg.window_m + 1):
            for recent in itertools.product([False, True], repeat=n):
                for streak in range(cfg.clean_k + 2):
                    bs = BreakerState(st, tuple(recent), streak, 0)
                    for k in Kind:
                        nb, _ = step(bs, k, 1, cfg)
                        if nb.state is not st or k in HARD_FAULTS:
                            out.add((k.value, st.value, nb.state.value))
    for t in sorted(out):
        print(" ".join(t))
    sys.exit(0)

rng = random.Random(int(sys.argv[3]))
real_append = audit.append
with tempfile.TemporaryDirectory() as d:
    for i in range(int(sys.argv[4])):
        p = os.path.join(d, f"{i}.jsonl")
        fail = [False]

        def flaky(path, ev):
            if fail[0]:
                raise audit.AuditWriteError("injected")
            return real_append(path, ev)
        engine.audit.append = flaky
        eng = engine.Engine(p, lib=object(), clock=lambda: 1)
        for _ in range(rng.randint(1, 40)):
            fail[0] = rng.random() < 0.05
            if rng.random() < 0.15:
                eng.acknowledge("op")
            else:
                k = rng.choice([Kind.OK] * 6 + [Kind.SOFT_SLOW] * 4 + [Kind.NON_FINITE, Kind.HARD_DEADLINE])
                eng._apply(k, 1, {})
                eng.record({"kind": "RUN", "state": eng.bs.state.value})
        engine.audit.append = real_append
        data = open(p, "rb").read() if os.path.exists(p) else b""
        print(data.hex() or "-", eng.bs.state.value)
