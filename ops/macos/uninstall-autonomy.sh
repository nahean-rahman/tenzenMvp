#!/usr/bin/env bash
# Removes the background service. Power settings are left as they are (undo with: sudo pmset -a autorestart 0; sudo pmset repeat cancel).
LABEL=com.tenzen.autodev
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null && echo "service stopped"
rm -f "$HOME/Library/LaunchAgents/$LABEL.plist" && echo "plist removed"
