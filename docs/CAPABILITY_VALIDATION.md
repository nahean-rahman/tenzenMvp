# Capability and access validation
Owner: CTO / devops-engineer. Remove the TEMPLATE marker only when this file holds real content (see the docs-sync skill).

Re-validated at kickoff against current official docs. Kit-time results (29 Nov 2026) are below as a starting point. **Re-check them**, because tools change.

| # | Assumption | Kit-time result (29 Nov 2026) | Kickoff result | Source |
|---|---|---|---|---|
| C1 | `/goal` sets a completion condition; the evaluator judges only the transcript; ≤4,000 chars; works with `claude -p` | Confirmed | Confirmed in use: this session runs under /goal (Claude Code 2.1.332) | code.claude.com/docs/en/goal |
| C2 | Auto mode available on founder plan | Unknown (plan-dependent) | Available: this session runs in auto mode | code.claude.com/docs/en/permission-modes |
| C3 | Subagents: `.claude/agents/*.md`; `tools`/`disallowedTools`/`model`; subagents can nest unless `Agent` removed; worktree isolation branches from the default branch | Confirmed | Kit files present; not loaded in this session (started in ~, not repo) — verify in repo session at M0 | code.claude.com/docs/en/sub-agents |
| C3b | Skills: `.claude/skills/<name>/SKILL.md`; `/skill-name` invocation | Confirmed | Present | code.claude.com/docs/en/skills |
| C3c | Hooks: SessionStart stdout becomes context (matchers startup/resume/clear/compact); PreToolUse exit 2 blocks; PreCompact; `${CLAUDE_PROJECT_DIR}` | Confirmed | Present; not active in this session (see C3) | code.claude.com/docs/en/hooks |
| C4 | `claude -p` loads project hooks/agents/skills/.mcp.json (no trust prompt); `--permission-mode auto`, `--permission-prompts none` (≥ v2.1.259), `--max-budget-usd`; `-p` defaults to Manual mode from v2.1.302 | Confirmed | Claude Code 2.1.332 ≥ 2.1.259 — flags available; headless run verified at runner install | code.claude.com/docs/en/headless |
| C5 | Vercel Container Runtime: Beta on all plans; scales in after 5 min idle (prod) / 30 s (preview) | Confirmed | Not needed (ADR-001 proposal: no Spring Boot) | vercel.com/docs/functions/runtimes/container |
| C6 | Vercel custom environments: Pro/Enterprise only (Pro: 1 per project); Hobby uses a preview branch domain | Confirmed | Confirmed: custom environments Pro only → Q D1 | vercel.com/docs/deployments/environments |
| C7 | Vercel Postgres retired; Postgres via Marketplace (Neon, Supabase, Prisma Postgres, Aurora) | Confirmed | Confirmed (Neon via Marketplace) — not yet provisioned | vercel.com/docs/postgres |
| C8 | Vercel MCP `https://mcp.vercel.com` (OAuth) | Confirmed | Connector connected; 403 on scope nahean-rahman-s-projects until consent | vercel.com/docs/agent-resources/vercel-mcp |
| C9 | Current stable versions of the chosen stack | To do at kickoff | Node 26.13.1 / npm 11.20 present; pnpm missing; framework versions pinned at M0 | |
| C10 | Marketing APIs (GA4 MP, Meta CAPI test events, feed specs) | To do at kickoff | Deferred per proposal A11 (marketing not in specs 00–13) | |
| C11 | `claude setup-token` gives a one-year subscription OAuth token (`CLAUDE_CODE_OAUTH_TOKEN`); macOS stores logins in the Keychain | Confirmed | Not yet run (founder: tenzenctl.sh token) | code.claude.com/docs/en/authentication |
| C12 | Usage-limit message includes the reset time (`You've hit your session limit · resets 3:45pm`); no documented auto-wait for `-p` (only interactive "Continue automatically at usage limit"), so the runner waits itself | Confirmed | Parser present; verify at runner install | code.claude.com/docs/en/errors |
| C13 | `/goal` is restored on every resume route including `--resume <session id>` (≥ v2.1.239) | Confirmed | Version 2.1.332 ≥ 2.1.239 | code.claude.com/docs/en/goal |
| C14 | Runner Mac: `pmset autorestart 1`, sleep 0, automatic login, launchd service loaded | To do on the Mac | FAIL: autorestart 0, sleep 1, autologin off, no launchd job → founder steps K7–K10 | local |

## Access checks
| Check | Command / method | Result | Date |
|---|---|---|---|
| GitHub auth | `gh auth status` | ✅ nahean-rahman; scopes repo, workflow, read:org, gist | 29 Nov 2026 |
| Repo permissions | `gh api repos/…/tenzenMvp` | ✅ admin, push, private | 29 Nov 2026 |
| Push branch | `git push -u origin m0-kickoff` | ✅ | 29 Nov 2026 |
| Open PR | `gh pr create --draft` | ✅ PR #1 (draft, kickoff review) | 29 Nov 2026 |
| Actions trigger | `gh run list` | ✅ ci + security queued on PR #1 (ci expected to fail until M0 config) | 29 Nov 2026 |
| Branch protection | `gh api …/branches/main/protection` | ❌ 403 — needs GitHub Pro for private repos | 29 Nov 2026 |
| Vercel CLI | `vercel whoami` | ❌ logged out | 29 Nov 2026 |
| Vercel connector | list_projects | ⚠️ 403 scope consent required | 29 Nov 2026 |
| Database select 1 | — | ⏳ Neon not provisioned | 29 Nov 2026 |
| `claude mcp list` | project servers | ⏳ vercel, playwright pending approval | 29 Nov 2026 |
| Playwright | `npx playwright --version` | ❌ not installed (M0) | 29 Nov 2026 |
| Email / storage sandbox | — | ⏳ not provisioned | 29 Nov 2026 |
