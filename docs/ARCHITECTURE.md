# Architecture

Tier 2 sits downstream of [paranoid-audit-infra](https://github.com/quantart61-ux/paranoid-audit-infra)
(Tier 1). Data flows one way: Tier 1 writes `audit_v2` JSONL; Tier 2 receives it, verifies it,
stores the exact bytes, re-checks them in the background and keeps an approval ledger.
**Tier 2 never unlocks Tier 1**: the breaker is reset only by `risk_cli ack` on Tier 1.

```text
Tier 1 risk_cli ──audit_v2 JSONL──▶ apps/api ──▶ packages/application ──▶ packages/domain
                                       │                 ▲    (use cases)        (pure rules)
                                       ▼                 │
                                   PostgreSQL ◀── apps/worker (VerifyChainIntegrity on every stream)
                                       ▲
apps/web (Next.js) ──HTTP only──▶ apps/api
```

| Layer | Path | May import | Enforced by |
|---|---|---|---|
| Domain | `packages/domain` | nothing (no `node:*`, no npm) | `.dependency-cruiser.cjs`, `scripts/prove_boundaries.sh` |
| Application | `packages/application` | domain only | same |
| API + PostgreSQL adapter | `apps/api` | application, domain, fastify, zod, drizzle, pg | — |
| Worker | `apps/worker` | application, `apps/api` db + runtime adapters | — |
| Web | `apps/web` | next, react; never `apps/api`, `apps/worker` or DB drivers | `web-no-backend` rule |

`scripts/prove_boundaries.sh` plants one forbidden import per rule and requires it to be reported,
so a rule that silently stopped working fails CI.

## CI jobs (all required for `main` except where noted by the owner's ruleset)

| Job | What it proves |
|---|---|
| `verify` | typecheck (strict), dependency rules + their proof, unit tests, fixture sha256 vs Tier 1 |
| `differential` | Tier 2 vs Tier 1's real Python on generated bodies and logs; breaker table vs Tier 1 `step()` |
| `integration` | use cases on PostgreSQL 16: retry, conflict, rollback, concurrency, SQL tamper |
| `compose` | docker compose build, HTTP ingest, worker, SQL tamper, dashboard HTML |
| `e2e` | `scripts/demo_e2e.sh`: real Tier 1 `risk_cli` logs through the whole system |
