#!/usr/bin/env bash
# End-to-end demo (Tier 2 SPEC 6) with REAL Tier 1 logs: each step runs Tier 1's `risk_cli`, then
# pushes the whole Tier 1 log to Tier 2 (lines already stored are skipped byte-for-byte).
#   1. 20 clean runs                       -> 201, NORMAL; worker --once HEALTHY
#   2. a run with NaN in the input          -> TRIPPED
#   3. one byte of raw_line changed in SQL  -> worker TAMPER_DETECTED (exit 3); byte restored -> HEALTHY
#   4. approval in Tier 2                   -> stored, breaker still TRIPPED (Tier 2 never unlocks Tier 1)
#   5. `risk_cli ack` + 5 clean runs on Tier 1 -> RECOVERY_PENDING -> NORMAL in Tier 2; worker HEALTHY
# Usage: scripts/demo_e2e.sh TIER1_DIR TIER1_PYTHON
# Env (defaults = docker compose): API, WORKER_ONCE, PSQL.
set -euo pipefail
T1=$1; PY=$2
API=${API:-http://127.0.0.1:3000}
WORKER_ONCE=${WORKER_ONCE:-docker compose run --rm -T worker node apps/worker/src/worker.ts --once}
PSQL=${PSQL:-docker compose exec -T db psql -U acp -d acp}
STREAM=${STREAM:-demo-$(date +%s)}
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
seq 1 100 > "$W/ok.txt"; { seq 1 50; echo nan; seq 52 100; } > "$W/nan.txt"
risk() { (cd "$T1" && "$PY" -m governance.risk_cli "$@" --log "$W/audit.jsonl" --state "$W/state.json" >/dev/null 2>&1) || true; }
push() {
  local code; code=$(curl -s -o "$W/r.json" -w '%{http_code}' -X POST -H 'content-type: application/x-ndjson' \
    --data-binary @"$W/audit.jsonl" "$API/v1/streams/$STREAM/ingest")
  echo "  ingest -> HTTP $code $(cat "$W/r.json")"; [ "$code" = 201 ]
}
state() { curl -fsS "$API/v1/streams/$STREAM/status" | "$PY" -c 'import json,sys; d=json.load(sys.stdin); print(d["breakerState"], d["integrity"], len(d["approvals"]))'; }
expect_state() { local got; got=$(state); echo "  status: $got"; [ "$got" = "$1" ] || { echo "FAIL: want '$1'"; exit 1; }; }
worker() { set +e; $WORKER_ONCE > "$W/w.out"; local rc=$?; set -e; grep "\"$STREAM\"" "$W/w.out" | sed 's/^/  worker: /'; return $rc; }
flip() { $PSQL -c "UPDATE audit_entries SET raw_line = set_byte(raw_line, 40, get_byte(raw_line, 40) # 1) WHERE stream_id='$STREAM' AND seq_id=$1" >/dev/null; }

echo "== 1. 20 clean Tier 1 runs"
for _ in $(seq 20); do risk run --losses "$W/ok.txt" --alpha 0.95; done
push; expect_state "NORMAL UNCHECKED 0"; worker; expect_state "NORMAL HEALTHY 0"

echo "== 2. a Tier 1 run with NaN in the input"
risk run --losses "$W/nan.txt" --alpha 0.95
push; expect_state "TRIPPED UNCHECKED 0"

echo "== 3. one byte of raw_line changed in PostgreSQL"
worker; flip 5
if worker; then echo "FAIL: worker did not detect the tamper"; exit 1; fi
expect_state "TRIPPED TAMPER_DETECTED 0"
flip 5; worker; expect_state "TRIPPED HEALTHY 0"

echo "== 4. approval in Tier 2 (ledger only)"
curl -fsS -X POST -H 'content-type: application/json' -d '{"operatorId":"alice","reason":"NaN input checked"}' \
  "$API/v1/streams/$STREAM/approvals" | "$PY" -c 'import json,sys; d=json.load(sys.stdin); print("  approval:", d["approval"]["trippedSeqId"], d["notice"][:60])'
expect_state "TRIPPED HEALTHY 1"

echo "== 5. risk_cli ack on Tier 1, then 5 clean runs"
risk ack --by alice
push; expect_state "RECOVERY_PENDING UNCHECKED 1"
for _ in $(seq 5); do risk run --losses "$W/ok.txt" --alpha 0.95; done
push; expect_state "NORMAL UNCHECKED 1"; worker; expect_state "NORMAL HEALTHY 1"
(cd "$T1" && "$PY" -m governance.risk_cli verify --log "$W/audit.jsonl" | sed 's/^/  tier1 verify: /')
echo "DEMO_E2E_OK stream=$STREAM lines=$(wc -l < "$W/audit.jsonl")"
