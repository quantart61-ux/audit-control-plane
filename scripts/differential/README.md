# Differential test against Tier 1

`run.sh TIER1_DIR PYTHON` generates inputs, runs them through Tier 1's Python
(`governance/audit.py`: `parse_body` + `_check_body_values`, and `verify_chain`) and through Tier 2's
domain, and requires the same verdict, error code (mapped to Tier 2 names), failing line, and,
for bodies, the same parsed value (integers exact, floats bit-exact, strings as UTF-16).

- `gen_bodies.py`: random JSON bodies, some damaged.
- `gen_logs.py`: valid logs written by Tier 1's own `audit.append`, then either damaged at random
  (most stop at the hash check) or "reforged" (one line edited, every entry_hash recomputed) so
  the damage reaches the parser, `v`, `seq_id`, `prev_hash` and `monotonic_ns` checks.
- `compare.py`: exact match, except ONE allowed difference (owner decision 1): Tier 2 rejects a
  non-integer `monotonic_ns` (`MONOTONIC_NOT_INT` at line k); Tier 1 does not check it.

CI runs it in the `differential` job with Python 3.12 and Tier 1's pinned requirements, at the
Tier 1 commit in `fixtures/audit_v2.SOURCE`.
