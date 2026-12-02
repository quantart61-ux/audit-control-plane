#!/usr/bin/env bash
# Plants one forbidden import per layer rule, checks that dependency-cruiser reports exactly that
# rule, and removes it again. A boundary rule that cannot fail proves nothing.
set -uo pipefail
cd "$(dirname "$0")/.."
planted=()
cleanup() {   # removes only the planted files and the probe dirs if now empty (never real code)
  for f in "${planted[@]}"; do rm -f "$f"; rmdir -p "$(dirname "$f")" 2>/dev/null; done; true; }
trap cleanup EXIT
fail=0
probe() {  # probe RULE FILE CONTENT [EXTRA_FILE EXTRA_CONTENT]
  local rule=$1 file=$2 content=$3
  mkdir -p "$(dirname "$file")"; printf '%s\n' "$content" > "$file"; planted+=("$file")
  if [ $# -ge 5 ]; then mkdir -p "$(dirname "$4")"; printf '%s\n' "$5" > "$4"; planted+=("$4"); fi
  out=$(npx --no-install depcruise packages apps --config .dependency-cruiser.cjs 2>&1); rc=$?
  if [ $rc -ne 0 ] && printf '%s' "$out" | grep -q "$rule"; then echo "PASS $rule is enforced"
  else echo "FAIL $rule: planted violation not reported (rc=$rc)"; printf '%s\n' "$out" | tail -5; fail=1; fi
  cleanup; planted=()
}
probe domain-no-outer-layers   packages/domain/src/__probe__.ts 'import "../../application/src/index.ts";'
probe domain-no-node-builtins  packages/domain/src/__probe__.ts 'import { createHash } from "node:crypto"; export const h = createHash;'
probe domain-no-npm-packages   packages/domain/src/__probe__.ts 'import { describe } from "vitest"; export const d = describe;'
probe application-only-domain  packages/application/src/__probe__.ts 'import { readFileSync } from "node:fs"; export const r = readFileSync;'
probe web-no-backend           apps/web/__probe__/x.ts 'import "../../api/__probe__/y.ts";' apps/api/__probe__/y.ts 'export const y = 1;'
out=$(npx --no-install depcruise packages apps --config .dependency-cruiser.cjs 2>&1) || { echo "FAIL clean tree is not clean"; echo "$out"; fail=1; }
[ $fail -eq 0 ] && echo "BOUNDARIES_PROVEN"
exit $fail
