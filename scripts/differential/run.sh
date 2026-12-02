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
[ $fail -eq 0 ] && echo DIFFERENTIAL_MATCHES_TIER1
exit $fail
