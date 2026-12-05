#!/usr/bin/env bash
# Single verification gate.
#   ./scripts/verify.sh kickoff
#   ./scripts/verify.sh M0..M6 [--base-url URL]   (E2E is cumulative: M0..Mn, i.e. regression included)
#   ./scripts/verify.sh all --base-url https://staging...
#   ./scripts/verify.sh ci                         (static + unit + API, used by GitHub Actions)
# Prints "VERIFY <target>: PASS|FAIL (...)" as its last line. Do not weaken this script.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2
TARGET="${1:-}"; shift || true
BASE_URL=""
while [ $# -gt 0 ]; do case "$1" in --base-url) BASE_URL="$2"; shift 2;; *) echo "unknown arg $1"; exit 2;; esac; done
[ -z "$TARGET" ] && { echo "usage: verify.sh kickoff|M0..M6|all|ci [--base-url URL]"; exit 2; }
# shellcheck source=/dev/null
source scripts/verify.config.sh
FAILS=(); PASSES=()

step() { # name, command
  local name="$1" cmd="$2"
  if [ -z "$cmd" ]; then echo "── $name: NOT CONFIGURED (set it in scripts/verify.config.sh)"; FAILS+=("$name(not configured)"); return; fi
  echo "── $name: $cmd"
  if bash -c "$cmd"; then PASSES+=("$name"); else FAILS+=("$name"); fi
}

case "$TARGET" in
  kickoff)
    step "docs" "node scripts/docs-check.mjs kickoff"
    step "traceability" "node scripts/trace-check.mjs kickoff"
    echo "── config: verify.config.sh commands set"
    CFG_OK=1; for v in LINT_CMD TYPECHECK_CMD UNIT_CMD API_CMD MIGRATE_CHECK_CMD E2E_CMD; do [ -n "${!v}" ] || { echo "   $v is empty"; CFG_OK=0; }; done
    if [ "$CFG_OK" = 1 ]; then PASSES+=("config"); else FAILS+=("config"); fi
    step "program-state" "[ \"\$(node scripts/program.mjs config kickoffComplete)\" = true ]"
    ;;
  ci)
    step "lint" "$LINT_CMD"; step "typecheck" "$TYPECHECK_CMD"; step "unit" "$UNIT_CMD"
    step "migrations" "$MIGRATE_CHECK_CMD"; step "api" "$API_CMD"
    step "docs" "node scripts/docs-check.mjs ci"; step "traceability" "node scripts/trace-check.mjs structure"
    ;;
  M[0-6]|all)
    M="$TARGET"; [ "$TARGET" = all ] && M=M6
    if [ -z "$BASE_URL" ]; then
      step "lint" "$LINT_CMD"; step "typecheck" "$TYPECHECK_CMD"; step "unit" "$UNIT_CMD"
      step "migrations" "$MIGRATE_CHECK_CMD"; step "api" "$API_CMD"
    fi
    GREP="$(node scripts/program.mjs tags "$M")"
    if [ -z "$GREP" ]; then echo "── e2e: no in-scope WF tags for $M"; FAILS+=("e2e(no tags)");
    else export E2E_GREP="$GREP" BASE_URL PLAYWRIGHT_BASE_URL="$BASE_URL"; step "e2e" "$E2E_CMD"; fi
    step "traceability" "node scripts/trace-check.mjs $TARGET"
    step "docs" "node scripts/docs-check.mjs $TARGET"
    if [ "$TARGET" = all ] || [ "$TARGET" = M6 ]; then
      # Protected staging (Vercel Authentication): send the automation bypass header when the secret is in the
      # environment. Expanded by the inner shell, so the printed command never contains the value. Asserts unchanged.
      VB='${VERCEL_AUTOMATION_BYPASS_SECRET:+-H "x-vercel-protection-bypass: $VERCEL_AUTOMATION_BYPASS_SECRET" -H "x-vercel-skip-toolbar: 1"}'
      [ -n "$BASE_URL" ] && step "staging-noindex" "curl -fsSI $VB '$BASE_URL' | grep -qi '^x-robots-tag:.*noindex' && curl -fsS $VB '$BASE_URL/robots.txt' | grep -qiE '^Disallow: /[[:space:]]*\$'"
      [ -n "$BASE_URL" ] && step "staging-health" "curl -fsS $VB '$BASE_URL/api/health' | grep -q '\"db\":\"ok\"'"
    fi
    ;;
  *) echo "unknown target $TARGET"; exit 2;;
esac

echo
echo "passed: ${PASSES[*]:-none}"
echo "failed: ${FAILS[*]:-none}"
if [ ${#FAILS[@]} -eq 0 ]; then echo "VERIFY $TARGET: PASS (${#PASSES[@]} checks, commit $(git rev-parse --short HEAD 2>/dev/null || echo n/a))"; exit 0
else echo "VERIFY $TARGET: FAIL (${#FAILS[@]} failed: ${FAILS[*]})"; exit 1; fi
