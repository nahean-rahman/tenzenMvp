# Running the autonomous agent on the Mac mini: power cuts, slow internet, usage limits

This document explains what happens automatically, what you set up once, and how to check on the agent.

## What happens automatically

| Event | What the kit does | Where |
|---|---|---|
| **Power cut** | The Mac powers back on by itself (`pmset autorestart`), logs in automatically, and launchd starts the supervisor. The runner sees that the last session never finished and **resumes that same Claude session** with `--resume`, which restores its active `/goal`. Uncommitted work is auto-committed to the milestone branch, and stale git locks are cleared. | `ops/macos/install-autonomy.sh`, `scripts/supervisor.sh`, `scripts/run-program.sh` |
| **Mac or script crash** | launchd `KeepAlive` restarts the supervisor within 30 s. A single-instance lock prevents duplicate runners. | `ops/macos/com.tenzen.autodev.plist.template` |
| **Usage limit reached** (session or weekly) | Claude Code prints `You've hit your … limit · resets <time>`. The runner parses the reset time, stores it in `.tenzen/runner.json` (so it survives reboots), sleeps until 3 minutes after the reset, then resumes the same session. This is **not** counted as a failed attempt. | `scripts/session-outcome.mjs`, `scripts/reset-wait.mjs` |
| **Internet down or very slow** | Before every session and git operation, the runner waits until `api.anthropic.com` and `github.com` respond, backing off from 30 s up to 10 min. Git operations retry up to 20 times. Git is tuned to abort only after 5 min below 1 KB/s. A session that dies on a network error is resumed, not counted. | `run-program.sh` (`wait_net`, `gitnet`) |
| **Mac trying to sleep** | `caffeinate` keeps it awake while the supervisor runs. Power settings disable system sleep. | `supervisor.sh`, installer |
| **Login expiry** | The supervisor uses a one-year token from `claude setup-token`, stored in your Keychain. If authentication still fails, the runner opens a `blocker:founder` issue and notifies you. | `tenzenctl.sh token` |
| **Something needs you** | macOS notification, a GitHub issue labelled `blocker:founder`, and optionally a phone push via ntfy (see below). | `scripts/notify.sh` |

Interruptions never count against `MAX_ATTEMPTS`. Only sessions that end normally without a verified milestone count.

## One-time setup (about 20 minutes)
1. **Dedicated macOS user (recommended).**
   - Create a standard user, for example `tenzen-agent`, on the Mac mini.
   - Do everything below while logged in as that user.
   - That user should hold only this repo and its logins.
2. **Automatic login.** System Settings → Users & Groups → *Automatically log in as* → `tenzen-agent`.
   - The agent needs a logged-in session to use the Keychain and the GitHub and Claude logins.
   - macOS only offers automatic login when **FileVault is off**. With FileVault on, the Mac waits at the unlock screen after every power cut and nothing runs until someone types the password.
   - That's the trade-off: unattended recovery, or full-disk encryption. With a dedicated user and the firewall on, turning FileVault off is a reasonable choice for a build machine. Decide what's acceptable for you.
3. **Install the tools as that user:**
   - Claude Code, Node LTS, Git, the GitHub CLI and the Vercel CLI.
   - Then sign in: `claude` and `/login`, `gh auth login`, `vercel login`.
   - Then clone the repo.
4. **Long-lived Claude token:** `./scripts/tenzenctl.sh token`. This runs `claude setup-token` (a one-year token for your Pro/Max/Team plan) and stores it in the Keychain.
5. **Install the service:** `./ops/macos/install-autonomy.sh`. It asks for your password once to set the power options, and it checks automatic login, FileVault, the tools and the token.
6. **Optional phone alerts:**
   - Install the ntfy app and subscribe to a long random topic name.
   - Put `NTFY_TOPIC=<that-name>` in `.tenzen/runner.env`.
   - ntfy.sh is a public third-party service, so use an unguessable topic and never put secrets in messages.
7. **Optional limits** go in the same `.tenzen/runner.env` file:
   ```
   MAX_ATTEMPTS=3
   MILESTONE_BUDGET_USD=150      # only meaningful with API-key billing
   PERMISSION_MODE=auto          # or dontAsk if your plan has no auto mode
   ```

## Hardware for load-shedding
- **Put the Mac mini AND the internet router/ONU on a UPS or IPS.** The software recovers from power cuts, but every cut loses a few minutes of agent work and risks corrupting a git write.
- A small online or line-interactive UPS (about 600–1000 VA) keeps both running through typical load-shedding.
- If the UPS has a USB cable, connect it. macOS then shows UPS options under Energy settings, so it can shut down cleanly before the battery runs out. With `autorestart`, it starts again when power returns.
- If your internet connection is unreliable, a second connection (such as a 4G router as failover) prevents long stalls. The runner already waits patiently for the network to return.

## Daily control (founder)
```
./scripts/tenzenctl.sh status      # service state, milestones, last events
./scripts/tenzenctl.sh logs        # live log
./scripts/tenzenctl.sh pause       # finish the current session, start nothing new
./scripts/tenzenctl.sh resume
./scripts/tenzenctl.sh wake        # skip a long wait (for example after you merged a PR)
./scripts/tenzenctl.sh unblock M3  # after fixing a blocker: reset attempts and continue
./scripts/tenzenctl.sh restart | stop | start
```

## Expectations
- A weekly usage limit can pause work for days. The runner waits and resumes on its own. If you want faster progress, a higher plan raises the limits.
- If a resumed session's transcript was damaged by a power cut, the resume fails quickly and the runner starts a fresh session for that milestone from the state in git. Agents commit small and run the `checkpoint` skill often, so little is lost.
- Recovery after a power cut needs: the Mac powering back on (requires `autorestart`), automatic login (requires FileVault off), and the network coming back. If one of these is missing, the agent continues as soon as you log in.
