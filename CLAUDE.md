# CLAUDE.md: audit-control-plane (Tier 2)

Spec: `docs/tier2/SPEC.md` and `docs/tier2/REVIEW.md` ("Owner decisions" override the spec) in
`quantart61-ux/paranoid-audit-infra`. Read both before any work. Reply to the owner in Vietnamese.

1. Honesty: state only what you ran or can cite; label guesses "hypothesis"; say "not run".
2. One phase at a time (SPEC section 7). Phase 2 is a hard gate: 13/13 fixtures, each asserting
   accept/reject, line number and the exact DomainError code.
3. Every behaviour change: a test that failed first, then a mutation shown red, then green.
4. Layers are enforced by `.dependency-cruiser.cjs`; never weaken a rule to make code pass.
   `packages/domain`: no `node:*`, no npm packages, no throws (return `Result`).
5. Never use `JSON.parse` to verify log lines; verify raw bytes.
6. `fixtures/audit_v2/` is a byte-exact copy of Tier 1; never edit it (CI checks sha256 and Tier 1).
7. Tier 2 never unlocks Tier 1. Approvals are a ledger only.
8. Never push to `main`. Merge a pull request only when every required check is green; never
   `--admin`. The owner merges, himself, any pull request that changes `CLAUDE.md`, `.claude/`,
   `.github/` or a ruleset.
9. Done means `pnpm verify` green, shown with its output, plus what is NOT verified.
