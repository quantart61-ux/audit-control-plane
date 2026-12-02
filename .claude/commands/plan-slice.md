Plan one vertical slice for: $ARGUMENTS
1. Name the SPEC section and phase it belongs to; refuse if it belongs to a later phase.
2. List the files to change (aim for under ~100 changed lines; otherwise propose a split).
3. Write the failing test FIRST and show it red (`pnpm test`).
4. Implement the smallest change, show it green, then break the code once and show the test red.
5. Run `pnpm verify` and report: changed files, evidence (commands + output), what is not verified.
