#!/usr/bin/env bash
# Founder-run (B-45): put staging email in Resend TEST MODE. ./scripts/ops/staging-email.sh
#   EMAIL_FROM             = "Tenzen Staging <onboarding@resend.dev>"  (Resend's shared test sender; no domain verification)
#   EMAIL_SANDBOX_REDIRECT = delivered@resend.dev                      (Resend test inbox: simulates delivery, reaches no person)
# Every staging email is redirected to EMAIL_SANDBOX_REDIRECT by the app (apps/web/src/server/email).
# Optional: pass your own Resend account email as $1 to receive staging mail yourself
# (Resend's test sender can only deliver to the account owner's address).
# No secret values are involved; names and values printed are non-secret.
set -euo pipefail
cd "$(dirname "$0")/../.."
PROJECT="tenzen-mvp"
REDIRECT="${1:-delivered@resend.dev}"
FROM="Tenzen Staging <onboarding@resend.dev>"
for c in vercel jq; do command -v "$c" >/dev/null || { echo "need $c"; exit 1; }; done

TMP="$(mktemp)"; chmod 600 "$TMP"; trap 'rm -f "$TMP"' EXIT
envs() { vercel api "/v10/projects/$PROJECT/env" 2>/dev/null; }

upsert() { # key value
  local key="$1" value="$2" id
  id="$(envs | jq -r --arg k "$key" '.envs[] | select(.key==$k and (.target|index("preview"))) | .id' | head -1)"
  if [ -n "$id" ]; then
    jq -n --arg v "$value" '{value:$v, target:["preview"], type:"encrypted"}' > "$TMP"
    vercel api "/v9/projects/$PROJECT/env/$id" -X PATCH --input "$TMP" >/dev/null
    echo "updated $key (preview)"
  else
    jq -n --arg k "$key" --arg v "$value" '{key:$k, value:$v, type:"encrypted", target:["preview"]}' > "$TMP"
    vercel api "/v10/projects/$PROJECT/env" -X POST --input "$TMP" >/dev/null
    echo "created $key (preview)"
  fi
  envs | jq -e --arg k "$key" '[.envs[] | select(.key==$k and (.target|index("preview")))] | length == 1' >/dev/null \
    || { echo "FAILED verifying $key"; exit 1; }
}
upsert EMAIL_FROM "$FROM"
upsert EMAIL_SANDBOX_REDIRECT "$REDIRECT"
echo "done. Tell Claude: 'staging email set'."
