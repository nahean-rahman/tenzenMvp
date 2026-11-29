#!/usr/bin/env bash
# Founder control panel for the autonomous runner on the Mac mini.
#   ./scripts/tenzenctl.sh status | logs | pause | resume | wake | unblock [M] | restart | stop | start | token
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
LABEL=com.tenzen.autodev; UIDN=$(id -u); PL="$HOME/Library/LaunchAgents/$LABEL.plist"
runner() { PROGRAM_STATE_FILE=.tenzen/runner.json node scripts/program.mjs "$@"; }
case "${1:-status}" in
  status)
    echo "== launchd"; launchctl print "gui/$UIDN/$LABEL" 2>/dev/null | grep -E "state =|pid =|last exit" || echo "not loaded"
    echo "== flags"; [ -f .tenzen/PAUSE ] && echo "PAUSED" || echo "running (not paused)"
    echo "== program (git, develop)"; node scripts/program.mjs status
    echo "== runner (local)"; cat .tenzen/runner.json 2>/dev/null || echo "{}"
    echo "== last events"; tail -n 15 logs/program/runner.log 2>/dev/null ;;
  logs)    tail -n 50 -f logs/program/runner.log logs/program/supervisor.log ;;
  pause)   touch .tenzen/PAUSE; echo "Paused. The current session finishes; no new session starts." ;;
  resume)  rm -f .tenzen/PAUSE; touch .tenzen/WAKE; echo "Resumed." ;;
  wake)    touch .tenzen/WAKE; echo "Supervisor will wake within a minute (skips any long wait)." ;;
  unblock) M="${2:-$(node scripts/program.mjs next)}"; runner field "$M" attempts 0; runner set "$M" in_progress "unblocked by founder" >/dev/null
           runner field "$M" wait_until -; touch .tenzen/WAKE; echo "Unblocked $M (attempts reset)." ;;
  restart) launchctl kickstart -k "gui/$UIDN/$LABEL" && echo "restarted" ;;
  stop)    launchctl bootout "gui/$UIDN/$LABEL" && echo "stopped (will not start at login until 'start')" ;;
  start)   launchctl bootstrap "gui/$UIDN" "$PL" && echo "started" ;;
  token)   echo "1) A browser opens; approve. 2) Copy the printed token. 3) Paste it at the Keychain prompt."
           claude setup-token
           security add-generic-password -U -a "$USER" -s tenzen-claude-oauth -w && echo "Stored in Keychain (service tenzen-claude-oauth). Restarting..." && launchctl kickstart -k "gui/$UIDN/$LABEL" ;;
  *) echo "usage: tenzenctl.sh status|logs|pause|resume|wake|unblock [M]|restart|stop|start|token"; exit 2 ;;
esac
