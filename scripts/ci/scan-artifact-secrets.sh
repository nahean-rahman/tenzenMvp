#!/usr/bin/env bash
# Refuses to let a CI artifact leave the runner if it contains a secret value (security review M6 S6-1).
# Usage: scripts/ci/scan-artifact-secrets.sh <path>...   Secrets are read from the environment by NAME and never
# printed; only the variable name of a hit is reported. Exit 1 on any hit, so the upload step is skipped.
set -uo pipefail
NAMES="VERCEL_AUTOMATION_BYPASS_SECRET TEST_SUPPORT_SECRET CRON_SECRET SEED_USER_PASSWORD"
hits=0; checked=0
for name in $NAMES; do
  val="${!name:-}"
  [ "${#val}" -ge 8 ] || continue
  checked=$((checked + 1))
  for p in "$@"; do
    [ -e "$p" ] || continue
    # -a: also scan binary files (trace zips are scanned unzipped below); -F fixed string; -q quiet.
    if grep -rqaF -- "$val" "$p"; then echo "::error::artifact path '$p' contains the value of $name"; hits=$((hits + 1)); fi
    # Zipped content (Playwright traces) is compressed, so grep cannot see it: refuse any zip outright.
    if find "$p" -name '*.zip' -print -quit 2>/dev/null | grep -q .; then
      echo "::error::artifact path '$p' contains zip files (traces); remote runs must not record traces"; hits=$((hits + 1))
    fi
  done
done
echo "artifact secret scan: $checked secret(s) checked, $hits hit(s)"
[ "$hits" -eq 0 ]
