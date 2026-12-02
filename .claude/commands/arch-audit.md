Audit the layer boundaries.
1. Run `pnpm lint:deps` and `pnpm prove:boundaries`; paste both outputs.
2. Grep `packages/domain` for `throw`, `JSON.parse`, `node:`, `Date.now`, `Math.random`; each hit
   is a finding unless it is in a test.
3. Check `packages/application` imports only `@acp/domain`.
4. Report findings with file:line; change nothing unless asked.
