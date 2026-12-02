# audit-control-plane (Tier 2)

A TypeScript verifier, store and approval ledger for the `audit_v2` logs of
[paranoid-audit-infra](https://github.com/quantart61-ux/paranoid-audit-infra) (Tier 1).
Spec: Tier 1 `docs/tier2/SPEC.md` + `docs/tier2/REVIEW.md` (owner decisions override the spec).

**Tier 2 never unlocks Tier 1.** An approval recorded here is a ledger entry; the breaker is reset
only by `risk_cli ack` on Tier 1, and Tier 2 shows it once it ingests the resulting log.

## Run it

```bash
docker compose up -d --build          # PostgreSQL 16, API :3000, worker, dashboard :3001
curl -X POST -H 'content-type: application/x-ndjson' \
  --data-binary @fixtures/audit_v2/tripped_ack_normal.jsonl http://127.0.0.1:3000/v1/streams/demo/ingest
```

Development:

```bash
pnpm install --frozen-lockfile
pnpm verify                                   # typecheck, layer rules + proof, unit tests
DATABASE_URL=postgresql://USER@HOST:PORT/postgres pnpm test:integration   # needs PostgreSQL 16
scripts/differential/run.sh TIER1_DIR TIER1_PYTHON                       # needs a Tier 1 checkout
scripts/demo_e2e.sh TIER1_DIR TIER1_PYTHON                               # needs compose up + Tier 1
```

## What is checked, and how

- **Same verdicts as Tier 1.** 13 golden fixtures (byte-identical copy, sha256 + compared with Tier 1
  in CI), each asserting accept/reject, line and error code; a differential test against Tier 1's real
  Python on tens of thousands of generated bodies and logs; the breaker rules compared with Tier 1's
  `step()` by exhaustive search.
- **Tamper detection.** The worker re-verifies stored raw bytes; CI flips one byte of `raw_line` in
  PostgreSQL and requires `TAMPER_DETECTED` (integration, compose and e2e jobs).
- **Real end to end.** `scripts/demo_e2e.sh` (CI job `e2e`) drives Tier 1's real `risk_cli` through
  clean runs, a NaN trip, a tamper, an approval, `ack` and recovery.
- Every behaviour has a test that was red first and a mutation shown red (see the pull requests).

Docs: [ARCHITECTURE](docs/ARCHITECTURE.md) · [DOMAIN_RULES](docs/DOMAIN_RULES.md) · [API_CONTRACT](docs/API_CONTRACT.md)

## Not done / known limits

- No authentication or multi-tenancy (out of scope, SPEC 8).
- The worker re-checks a stream page by page (1000 rows; tested with 2500 rows in memory and on
  PostgreSQL); streams of millions of rows were not measured.
- Nesting deeper than 900 is refused here; Tier 1's Python accepts up to about 9995, but Tier 1's
  writer cannot produce more than about 254.
- Base images in the Dockerfiles and compose are pinned by digest (`tests/images-pinned.test.ts`);
  the PostgreSQL service image in `.github/workflows/ci.yml` still uses the tag `postgres:16.15`.
