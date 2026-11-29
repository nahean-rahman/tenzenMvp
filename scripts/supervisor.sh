#!/usr/bin/env bash
# Tenzen autonomous supervisor — keeps the program runner alive forever on the Mac mini.
# Started at login by launchd (ops/macos/com.tenzen.autodev.plist, KeepAlive) and restarted if it dies.
#  - keeps the Mac awake while working (caffeinate)
#  - single instance (lock), survives power cuts (launchd restarts it after auto-login)
#  - waits for the network; backs off on errors; honours .tenzen/PAUSE; wakes early on .tenzen/WAKE
#  - loads the long-lived Claude token from the macOS Keychain if present (tenzenctl.sh token)
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
mkdir -p .tenzen logs/program
LOCK=.tenzen/supervisor.pid
if [ -f "$LOCK" ] && kill -0 "$(cat "$LOCK")" 2>/dev/null; then echo "supervisor already running (pid $(cat "$LOCK"))"; exit 0; fi
echo $$ > "$LOCK"; trap 'rm -f "$LOCK"' EXIT

log() { echo "[$(date -u +%FT%TZ)] supervisor: $*" | tee -a logs/program/supervisor.log; }
command -v caffeinate >/dev/null && { caffeinate -dimsu -w $$ & }          # macOS: no sleep while we run
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export PNPM_FETCH_RETRIES=6 npm_config_fetch_retries=6 npm_config_fetch_retry_maxtimeout=180000 GIT_TERMINAL_PROMPT=0
if [ -z "${CLAUDE_CODE_OAUTH_TOKEN:-}" ] && command -v security >/dev/null; then
  TOK="$(security find-generic-password -a "$USER" -s tenzen-claude-oauth -w 2>/dev/null || true)"
  [ -n "$TOK" ] && export CLAUDE_CODE_OAUTH_TOKEN="$TOK" && log "using Claude token from Keychain"
fi
[ -f .tenzen/runner.env ] && . .tenzen/runner.env   # optional: MAX_ATTEMPTS, MILESTONE_BUDGET_USD, PERMISSION_MODE, NTFY_TOPIC

nap() { # seconds; wakes early on .tenzen/WAKE
  local end=$(( $(date +%s) + $1 )); while [ "$(date +%s)" -lt "$end" ]; do [ -f .tenzen/WAKE ] && { rm -f .tenzen/WAKE; log "woken early"; return; }; sleep 30; done; }

log "started (pid $$)"
while true; do
  if [ -f .tenzen/PAUSE ]; then nap 300; continue; fi
  ./scripts/run-program.sh >> logs/program/runner.out 2>&1
  RC=$?
  LAST="$(tail -n 3 logs/program/runner.log 2>/dev/null)"
  case "$RC" in
    0)  if grep -q "ALL MILESTONES VERIFIED" <<<"$LAST"; then log "program complete; idling"; nap 43200
        elif grep -q "awaits founder merge" <<<"$LAST"; then log "waiting for founder merge"; nap 900
        else nap 120; fi ;;
    2)  log "precondition not met (see logs/program/runner.out); retry in 30 min"; nap 1800 ;;
    3)  log "network/git unavailable; retry in 2 min"; nap 120 ;;
    4)  log "milestone blocked; waiting for founder (tenzenctl.sh unblock)"; nap 3600 ;;
    5)  log "develop fails verification; waiting for founder"; nap 3600 ;;
    6)  log "Claude auth problem; waiting for founder (tenzenctl.sh token)"; nap 1800 ;;
    *)  log "runner exited rc=$RC; restarting in 5 min"; nap 300 ;;
  esac
done
