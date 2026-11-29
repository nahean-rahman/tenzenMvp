#!/usr/bin/env bash
# Founder notifications. Always: macOS notification (if on a Mac). Optional: push to a phone via ntfy
# (set NTFY_TOPIC in .tenzen/runner.env to a long random topic name and subscribe in the ntfy app).
MSG="${1:-Tenzen runner update}"
command -v osascript >/dev/null && osascript -e "display notification \"${MSG//\"/\'}\" with title \"Tenzen autodev\"" >/dev/null 2>&1
[ -f "$(dirname "$0")/../.tenzen/runner.env" ] && . "$(dirname "$0")/../.tenzen/runner.env"
if [ -n "${NTFY_TOPIC:-}" ]; then curl -s --max-time 15 -d "$MSG" "https://ntfy.sh/${NTFY_TOPIC}" >/dev/null 2>&1; fi
exit 0
