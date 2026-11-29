# Tenzen.shop × Claude Code — autonomous development kit (v3, Mac mini edition)

The kit runs an engineering organization inside Claude Code:
- a CTO/orchestrator (the main session) and 18 specialist agents
- tooling discovery
- one kickoff that collects every founder decision and verifies access
- verification gates
- an **always-on runner** that advances M0 → M6 by itself and survives power cuts, slow internet and usage limits

The approved **wireframes (132), design system and 15 spec docs are already bundled**, with checksums in `design/MANIFEST.sha256`. `CHANGE_REPORT.md` lists what changed.

## What's in the box
| Path | Purpose |
|---|---|
| `CLAUDE.md` (+ imports `docs/ORCHESTRATION.md`) | Rules loaded in every session |
| `docs/spec/` | The 14 MVP build docs (00–13) and the legacy Visily note, copied verbatim from the Project |
| `design/wireframes/` | WF-001 … WF-132 (`.dc.html`, open in a browser), the index canvas and `canvas.json` |
| `design/tokens/`, `design/system/` | Canonical tokens and fonts (Plus Jakarta Sans, Inter, JetBrains Mono), plus the design-system rules and reference components |
| `docs/KICKOFF.md` | Mandatory kickoff: verify sources, validate capabilities, tooling, inventories, ONE questionnaire, access checks |
| `docs/GOALS.md` | `/goal` per milestone, the mapping of all 132 screens to milestones, the journeys |
| `.claude/agents/` (18), `.claude/skills/` (4), `.claude/settings.json`, `.mcp.json` | Specialists, procedures, permissions, guard hooks, MCP |
| `scripts/verify.sh`, `trace-check.mjs`, `docs-check.mjs` | The verification gate |
| `scripts/merge-milestone.sh` | Gated merge into `develop` |
| `scripts/run-program.sh`, `supervisor.sh`, `session-outcome.mjs`, `reset-wait.mjs` | Autonomous runner with power-cut, network and usage-limit recovery |
| `ops/macos/` | One-command installer for the Mac mini (power settings, launchd service) |
| `scripts/tenzenctl.sh` | Your control panel: status, pause, resume, unblock, token |
| `docs/OPERATIONS_RESILIENCE.md` | How recovery works, plus UPS and network advice |

## One-time setup on the Mac mini (about 45 minutes)
1. **macOS user and login.** Create a dedicated user (for example `tenzen-agent`) and set it to log in automatically. FileVault must be off for that. See `docs/OPERATIONS_RESILIENCE.md` for the trade-off.
2. **Tools.** Install Claude Code (v2.1.259 or newer), Node LTS, Git, the GitHub CLI and the Vercel CLI, then sign in to each:
   ```
   claude              # then type /login
   gh auth login
   vercel login
   ```
3. **Repo.** Create or clone the Tenzen GitHub repo, unzip this kit into its root, and verify it:
   ```
   shasum -a 256 -c design/MANIFEST.sha256 --quiet
   git add -A && git commit -m "chore: add Claude Code development kit" && git push
   ```
4. **Vercel and the database.**
   - Run `vercel link`.
   - In Vercel, open Marketplace → Neon and install it for the project.
   - Start `claude` and run `/mcp` to authorize the Vercel MCP connection.
5. **Long-lived Claude login:** `./scripts/tenzenctl.sh token`

## Kickoff (one interactive session; your answers take about an hour)
`claude`, then Shift+Tab to Plan Mode, then paste `docs/KICKOFF.md`. Answer the question cards in one sitting. Add the secret values with `vercel env add` and `gh secret set` when Claude lists the names. Merge the kickoff PR into `develop`.

## Start the autonomous run
```
./ops/macos/install-autonomy.sh     # power-loss restart, no sleep, launchd service; starts immediately
./scripts/tenzenctl.sh status
```
From now on the Mac works through M0 → M6 by itself:
- **Power cut:** it restarts and resumes the interrupted session.
- **Usage limit:** it waits for the reset time and continues.
- **Internet down:** it waits and retries.

You hear from it only when it needs you: a GitHub issue labelled `blocker:founder`, a Mac notification, and optional phone pushes via ntfy. If you didn't grant auto-merge, it also stops at each green PR for you to merge.

**Put the Mac mini and your router on a UPS/IPS.** That's the single biggest reliability win during load-shedding.

## Realistic expectations
- The spec's roadmap is about 18 weeks for a 7-person team. The agent compresses this a lot, but expect weeks of wall-clock time.
- Weekly usage limits add pauses, which are automatic and resumable.
- The gates make sure nothing counts as "done" without evidence.
