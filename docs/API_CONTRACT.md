# API contract (apps/api)

64-bit values are JSON strings. In event payloads an int64 is `{"$int":"..."}` and a non-finite
float is `{"$nf":"NaN"|"+Inf"|"-Inf"}` (Tier 1 reserves `$` keys, so these never collide with data).
Stream ids: `[A-Za-z0-9._-]{1,128}`.

| Method and path | Body | Responses |
|---|---|---|
| `POST /v1/streams/:id/ingest[?parent=ID]` | `application/x-ndjson`, raw Tier 1 lines | 201 `{ingested, skipped, headSeqId, headHash, breakerState, warnings}` · 409 `CONFLICT_TAMPER {seqId, line}` · 422 `VERIFY_FAILED {code, line, detail}` · 415 other content type · 413 too large · 400 bad id |
| `GET /v1/streams` | — | 200 `{streams: [{streamId, breakerState, integrity, headSeqId, parentStreamId}]}` |
| `GET /v1/streams/:id/status` | — | 200 head, breaker, integrity, `lastVerifiedAt`, last 20 approvals · 404 |
| `GET /v1/streams/:id/entries?afterSeq=-1&limit=100` | — | 200 `{entries, nextAfterSeq}` (limit 1..1000) · 404 · 400 |
| `POST /v1/streams/:id/approvals` | JSON `{operatorId, reason}` (strict) | 201 `{approval, tier1Command, notice}` · 409 not TRIPPED · 404 · 400 |
| `GET /health` | — | 200 `{status:"ok", database:"ok"}` · 503 |

Ingest is all or nothing. Lines that overlap stored ones must be byte-identical (an exact retry is
skipped); any difference is a 409 and an alert. `line` numbers count from the start of the request.
An approval is a ledger entry only: it never writes the log and never changes the breaker state.
