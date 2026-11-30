#!/usr/bin/env bash
# One-time staging setup, run BY THE FOUNDER (B-01): ./scripts/ops/staging-secrets.sh
# Generates every staging secret locally and pipes it straight into Vercel (Preview) or GitHub
# Actions secrets. No value is ever printed. The seed password is copied to your clipboard
# so you can save it in your password manager (I4).
# Safe to re-run: names that already exist are skipped.
set -euo pipefail
cd "$(dirname "$0")/../.."
PROJECT="tenzen-mvp"

for c in vercel gh openssl; do command -v "$c" >/dev/null || { echo "need $c"; exit 1; }; done
[ -f .vercel/project.json ] || { echo "run 'vercel link --project $PROJECT' first"; exit 1; }

command -v jq >/dev/null || { echo "need jq"; exit 1; }
# Uses the Vercel REST API (not `vercel env add`, whose v68 positional syntax silently created
# nothing on 29 Nov 2026). Values travel only through stdin and a 0600 temp file.
preview_keys() { vercel api "/v10/projects/$PROJECT/env" 2>/dev/null | jq -r '.envs[] | select(.target | index("preview")) | .key'; }
EXISTING="$(preview_keys)"
has() { grep -qx "$1" <<<"$EXISTING"; }
ENV_TMP="$(mktemp)"; chmod 600 "$ENV_TMP"; trap 'rm -f "$ENV_TMP"' EXIT

add_env() { # name value [type: encrypted|sensitive]
  local name="$1" value="$2" type="${3:-encrypted}"
  if has "$name"; then echo "skip   $name (already set)"; return; fi
  printf %s "$value" | jq -Rs --arg k "$name" --arg t "$type" '{key:$k, value:., type:$t, target:["preview"]}' > "$ENV_TMP"
  vercel api "/v10/projects/$PROJECT/env" -X POST --input "$ENV_TMP" >/dev/null
  : > "$ENV_TMP"
  if preview_keys | grep -qx "$name"; then echo "set    $name (preview, verified)"
  else echo "FAILED $name was not created on Vercel"; exit 1; fi
}
rand() { openssl rand -base64 "$1" | tr -d '\n'; }

# Plain configuration
add_env APP_ENV staging
add_env ROBOTS_NOINDEX true
add_env MARKETING_MODE off
add_env EMAIL_FROM "Tenzen Staging <no-reply@example.test>"

# Secrets (never printed)
add_env AUTH_SECRET "$(rand 32)" sensitive
add_env CRON_SECRET "$(rand 32)" sensitive
add_env BANK_DETAILS_ENCRYPTION_KEY "$(rand 32)" sensitive

# Seed password for the fictional @example.test accounts: Vercel + GitHub + your clipboard
if has SEED_USER_PASSWORD; then
  echo "skip   SEED_USER_PASSWORD (already set; your copy is in your password manager)"
else
  SEED_PW="Tz-$(openssl rand -hex 6)-$(openssl rand -hex 6)!"
  add_env SEED_USER_PASSWORD "$SEED_PW" sensitive
  printf %s "$SEED_PW" | gh secret set STAGING_SEED_USER_PASSWORD >/dev/null
  echo "set    STAGING_SEED_USER_PASSWORD (GitHub Actions)"
  if command -v pbcopy >/dev/null; then printf %s "$SEED_PW" | pbcopy; echo "copied NEW seed password to clipboard: replace the saved copy in your password manager now"; fi
  unset SEED_PW
fi

# Protection Bypass for Automation (I2): generated here, stored in Vercel and GitHub only
if gh secret list 2>/dev/null | awk '{print $1}' | grep -qx VERCEL_AUTOMATION_BYPASS_SECRET; then
  echo "skip   VERCEL_AUTOMATION_BYPASS_SECRET (already set)"
else
  BYPASS="$(openssl rand -hex 16)"
  TMP="$(mktemp)"; chmod 600 "$TMP"
  printf '{"generate":{"secret":"%s","note":"GitHub Actions e2e (staging)"}}' "$BYPASS" > "$TMP"
  vercel api "/v1/projects/$PROJECT/protection-bypass" -X PATCH --input "$TMP" >/dev/null
  printf %s "$BYPASS" | gh secret set VERCEL_AUTOMATION_BYPASS_SECRET >/dev/null
  unset BYPASS; rm -f "$TMP"
  echo "set    VERCEL_AUTOMATION_BYPASS_SECRET (Vercel project + GitHub Actions)"
fi
echo "done. Names only were printed. Tell Claude: 'staging secrets set'."
