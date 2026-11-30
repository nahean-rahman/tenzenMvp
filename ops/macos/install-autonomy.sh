#!/usr/bin/env bash
# One-time setup on the Mac mini so the autonomous runner survives power cuts and keeps going.
# Run from the repo root as the macOS user that will run the agent:  ./ops/macos/install-autonomy.sh
# It asks for your password once (sudo) for the power settings.
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 1
REPO="$(pwd)"; LABEL=com.tenzen.autodev; PL="$HOME/Library/LaunchAgents/$LABEL.plist"
[ "$(uname)" = Darwin ] || { echo "This script is for macOS."; exit 1; }
ok(){ echo "  ✓ $*"; }; warn(){ echo "  ! $*"; }

echo "1) Power: restart automatically after a power failure, never sleep, wake for network"
sudo pmset -a autorestart 1 && ok "autorestart after power loss"
sudo pmset -a sleep 0 disksleep 0 powernap 0 womp 1 tcpkeepalive 1 && ok "no system/disk sleep; Wake-on-LAN; TCP keepalive"
sudo pmset -a displaysleep 10 && ok "display sleeps after 10 min (the system stays awake)"
sudo pmset repeat wakeorpoweron MTWRFSU 06:00:00 && ok "safety net: power on / wake daily at 06:00"
pmset -g | grep -E "autorestart|^ sleep|womp" | sed 's/^/     /'

echo "2) Login after a reboot (needed for launchd agents, Keychain and GitHub/Claude logins)"
if fdesetup status 2>/dev/null | grep -q "On"; then
  warn "FileVault is ON: after a power cut the Mac stops at the unlock screen and nothing runs until someone types the password."
  warn "For fully unattended recovery use a dedicated macOS user for the agent, turn FileVault off (System Settings → Privacy & Security → FileVault), and enable automatic login."
else ok "FileVault off"; fi
AL="$(defaults read /Library/Preferences/com.apple.loginwindow autoLoginUser 2>/dev/null || true)"
if [ "$AL" = "$USER" ]; then ok "automatic login is set for $USER"
else warn "Automatic login is not set for $USER. Set it: System Settings → Users & Groups → Automatically log in as → $USER"; fi

echo "3) Tools on PATH"
for c in claude node git gh vercel curl; do command -v "$c" >/dev/null && ok "$c: $(command -v "$c")" || warn "$c not found — install it (see docs/ENVIRONMENT_SETUP.md)"; done

echo "4) Git tuned for slow/unstable internet"
git config --global http.lowSpeedLimit 1000 && git config --global http.lowSpeedTime 300 && ok "git aborts only after 5 min below 1 KB/s (the runner retries)"
git config --global fetch.prune true

echo "5) Claude login that survives reboots"
if security find-generic-password -a "$USER" -s tenzen-claude-oauth >/dev/null 2>&1; then ok "long-lived Claude token present in Keychain"
else warn "No long-lived token yet. Recommended: ./scripts/tenzenctl.sh token  (one-year token from 'claude setup-token', stored in Keychain)"; fi

echo "6) Background service (launchd LaunchAgent: starts at login, restarts if it stops)"
mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
sed -e "s|__REPO__|$REPO|g" -e "s|__HOME__|$HOME|g" ops/macos/com.tenzen.autodev.plist.template > "$PL"
plutil -lint "$PL" >/dev/null && ok "plist valid: $PL"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PL" && launchctl enable "gui/$(id -u)/$LABEL" && ok "service loaded"
echo
echo "Done. Check with: ./scripts/tenzenctl.sh status   ·  Pause: tenzenctl.sh pause  ·  Logs: tenzenctl.sh logs"
echo "Strongly recommended: put the Mac mini AND the internet router on a UPS/IPS (see docs/OPERATIONS_RESILIENCE.md)."
