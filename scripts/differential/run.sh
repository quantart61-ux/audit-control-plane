#!/usr/bin/env bash
# Differential test against Tier 1 (paranoid-audit-infra): bodies through parse_body, whole logs
# through verify_chain, both compared line by line with Tier 2. Any difference fails.
# Usage: scripts/differential/run.sh TIER1_DIR PYTHON [SEEDS] [N_BODIES] [N_LOGS]
set -uo pipefail
T1=$1; PY=$2; SEEDS=${3:-"1 2 3"}; NB=${4:-20000}; NL=${5:-1500}
D=$(cd "$(dirname "$0")" && pwd); W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
fail=0
for s in $SEEDS; do
  "$PY" "$D/gen_bodies.py" "$s" "$NB" > "$W/b.hex"
  "$PY" "$D/py_verify.py" "$T1" "$W/b.hex" --bodies > "$W/b.py"
  node "$D/ts_verify.mjs" "$W/b.hex" --bodies > "$W/b.ts"
  nb=$("$PY" "$D/compare.py" "$W/b.py" "$W/b.ts" >"$W/b.cmp" && echo 0 || echo 1)
  "$PY" "$D/gen_logs.py" "$T1" "$s" "$NL" > "$W/l.hex"
  "$PY" "$D/py_verify.py" "$T1" "$W/l.hex" > "$W/l.py"
  node "$D/ts_verify.mjs" "$W/l.hex" > "$W/l.ts"
  nl=$("$PY" "$D/compare.py" "$W/l.py" "$W/l.ts" >"$W/l.cmp" && echo 0 || echo 1)
  echo "seed=$s bodies=$(wc -l < "$W/b.hex") accepted=$(grep -c '^OK' "$W/b.py") $(tail -1 "$W/b.cmp") | logs=$(wc -l < "$W/l.hex") accepted=$(grep -c '^OK' "$W/l.py") $(tail -1 "$W/l.cmp")"
  echo "  log results: $(cut -d' ' -f1-2 "$W/l.py" | sort | uniq -c | sort -rn | awk '{printf "%s %s %s; ", $1, $2, $3}')"
  if [ "$nb" -ne 0 ] || [ "$nl" -ne 0 ]; then fail=1; cat "$W/b.cmp" "$W/l.cmp"; fi
done
# Breaker auditor: (1) its table of legal steps equals what Tier 1's step() can log (exhaustive
# search); (2) every log written by Tier 1's real Engine (random kinds, random write failures)
# passes, and Tier 2's state equals the engine's unless the engine went TRIPPED with no record.
"$PY" "$D/breaker_oracle.py" table "$T1" > "$W/tab.py"
node "$D/ts_breaker.mjs" table > "$W/tab.ts"
if [ -s "$W/tab.py" ] && diff "$W/tab.py" "$W/tab.ts" >/dev/null; then echo "breaker table: $(wc -l < "$W/tab.py") legal steps, same as Tier 1 step()"
else echo "breaker table differs from Tier 1 step()"; diff "$W/tab.py" "$W/tab.ts"; fail=1; fi
for s in $SEEDS; do
  "$PY" "$D/breaker_oracle.py" logs "$T1" "$s" "$NL" > "$W/bl.txt"
  node "$D/ts_breaker.mjs" logs "$W/bl.txt" > "$W/bl.ts"
  r=$(paste -d' ' "$W/bl.txt" "$W/bl.ts" | awk '{ if ($3 != "OK") bad++; else if ($2 == $4) same++; else if ($2 == "TRIPPED") silent++; else bad++ }
        END { printf "same_state=%d silent_trip=%d bad=%d", same, silent, bad }')
  echo "seed=$s breaker logs from Tier 1 Engine=$(wc -l < "$W/bl.txt") $r"
  case "$r" in *" bad=0") ;; *) fail=1; paste -d' ' "$W/bl.txt" "$W/bl.ts" | awk '$3 != "OK"' | cut -c1-20,1000- | head -3;; esac
done
[ $fail -eq 0 ] && echo DIFFERENTIAL_MATCHES_TIER1
exit $fail
