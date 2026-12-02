#!/usr/bin/env bash
# Smoke test of docker-compose.yml: build, start, ingest Tier 1 fixtures over HTTP, one worker pass
# (HEALTHY), change one byte of raw_line in PostgreSQL, worker pass again (TAMPER_DETECTED, exit 3).
set -euo pipefail
cd "$(dirname "$0")/.."
trap 'docker compose logs --no-color api worker web | tail -40; docker compose down -v' EXIT
docker compose up -d --build --wait db api web
API=http://127.0.0.1:3000
curl -fsS "$API/health"; echo
code=$(curl -s -o /tmp/r.json -w '%{http_code}' -X POST -H 'content-type: application/x-ndjson' \
  --data-binary @fixtures/audit_v2/tripped_ack_normal.jsonl "$API/v1/streams/smoke/ingest")
cat /tmp/r.json; echo; [ "$code" = 201 ] || { echo "ingest: HTTP $code"; exit 1; }
code=$(curl -s -o /tmp/r.json -w '%{http_code}' -X POST -H 'content-type: application/x-ndjson' \
  --data-binary @fixtures/audit_v2/one_byte_edit.jsonl "$API/v1/streams/bad/ingest")
cat /tmp/r.json; echo; [ "$code" = 422 ] || { echo "tampered ingest: HTTP $code"; exit 1; }
docker compose run --rm worker node apps/worker/src/worker.ts --once
docker compose exec -T db psql -U acp -d acp -c \
  "UPDATE audit_entries SET raw_line = set_byte(raw_line, 30, get_byte(raw_line, 30) # 1) WHERE stream_id='smoke' AND seq_id=1"
set +e
docker compose run --rm worker node apps/worker/src/worker.ts --once; rc=$?
set -e
[ "$rc" = 3 ] || { echo "worker after tamper: exit $rc, want 3"; exit 1; }
curl -fsS "$API/v1/streams/smoke/status" | grep -q '"integrity":"TAMPER_DETECTED"'
# dashboard (server-rendered HTML): notice, states, the NonFinite marker apart from the string "NaN"
curl -fsS -X POST -H 'content-type: application/x-ndjson' --data-binary @fixtures/audit_v2/nan_vs_string.jsonl "$API/v1/streams/nan/ingest" >/dev/null
for i in $(seq 30); do curl -fsS -o /tmp/home.html http://127.0.0.1:3001/ && break; sleep 1; done
grep -q 'data-state="TAMPER_DETECTED"' /tmp/home.html
curl -fsS -o /tmp/s.html http://127.0.0.1:3001/streams/nan
grep -q 'does NOT unlock the Tier 1 circuit breaker' /tmp/s.html
grep -q 'data-token="nonfinite"' /tmp/s.html
grep -q '&quot;NaN&quot;' /tmp/s.html
echo COMPOSE_SMOKE_OK
