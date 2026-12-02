# audit-control-plane (Tier 2)

A TypeScript verifier and approval ledger for the `audit_v2` logs of
[paranoid-audit-infra](https://github.com/quantart61-ux/paranoid-audit-infra) (Tier 1).
Spec: `docs/tier2/SPEC.md` and `docs/tier2/REVIEW.md` in that repository.

Status: Phase 3 (domain, application use cases, PostgreSQL adapter). No HTTP API or web UI yet.

- `packages/domain`: strict parser, hash-chain verifier and breaker auditor, checked against Tier 1's
  13 golden fixtures and, in CI, against Tier 1's real Python (`scripts/differential/`).
- `packages/application`: `ingestAuditBatch`, `verifyChainIntegrity`, `recordRecoveryApproval`.
- `apps/api/src/db`: PostgreSQL schema (`schema.sql`, Drizzle mirror) and repository.

```bash
pnpm install --frozen-lockfile
pnpm verify      # typecheck, dependency rules, boundary proof, tests
DATABASE_URL=postgresql://USER@HOST:PORT/postgres pnpm test:integration   # needs a PostgreSQL 16
```

What Phase 1 proves (each with a check that has been seen failing):
- Layer rules: `scripts/prove_boundaries.sh` plants one forbidden import per rule and requires
  dependency-cruiser to report it.
- Fixtures: `fixtures/audit_v2/` is a byte-exact copy of Tier 1's 13 golden fixtures and manifest
  (`tests/fixtures-integrity.test.ts`, and CI compares with Tier 1 at the recorded commit).

Tier 2 never unlocks Tier 1: an approval recorded here is a ledger entry only.
