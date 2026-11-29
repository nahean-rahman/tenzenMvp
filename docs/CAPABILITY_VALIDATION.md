# Capability and access validation
<!-- TEMPLATE -->
Owner: CTO / devops-engineer. Remove the TEMPLATE marker only when this file holds real content (see the docs-sync skill).

Re-validated at kickoff against current official docs. Kit-time results (29 Nov 2026) are below as a starting point. **Re-check them**, because tools change.

| # | Assumption | Kit-time result (29 Nov 2026) | Kickoff result | Source |
|---|---|---|---|---|
| C1 | `/goal` sets a completion condition; the evaluator judges only the transcript; ≤4,000 chars; works with `claude -p` | Confirmed | | code.claude.com/docs/en/goal |
| C2 | Auto mode available on founder plan | Unknown (plan-dependent) | | code.claude.com/docs/en/permission-modes |
| C3 | Subagents: `.claude/agents/*.md`; `tools`/`disallowedTools`/`model`; subagents can nest unless `Agent` removed; worktree isolation branches from the default branch | Confirmed | | code.claude.com/docs/en/sub-agents |
| C3b | Skills: `.claude/skills/<name>/SKILL.md`; `/skill-name` invocation | Confirmed | | code.claude.com/docs/en/skills |
| C3c | Hooks: SessionStart stdout becomes context (matchers startup/resume/clear/compact); PreToolUse exit 2 blocks; PreCompact; `${CLAUDE_PROJECT_DIR}` | Confirmed | | code.claude.com/docs/en/hooks |
| C4 | `claude -p` loads project hooks/agents/skills/.mcp.json (no trust prompt); `--permission-mode auto`, `--permission-prompts none` (≥ v2.1.259), `--max-budget-usd`; `-p` defaults to Manual mode from v2.1.302 | Confirmed | | code.claude.com/docs/en/headless |
| C5 | Vercel Container Runtime: Beta on all plans; scales in after 5 min idle (prod) / 30 s (preview) | Confirmed | | vercel.com/docs/functions/runtimes/container |
| C6 | Vercel custom environments: Pro/Enterprise only (Pro: 1 per project); Hobby uses a preview branch domain | Confirmed | | vercel.com/docs/deployments/environments |
| C7 | Vercel Postgres retired; Postgres via Marketplace (Neon, Supabase, Prisma Postgres, Aurora) | Confirmed | | vercel.com/docs/postgres |
| C8 | Vercel MCP `https://mcp.vercel.com` (OAuth) | Confirmed | | vercel.com/docs/agent-resources/vercel-mcp |
| C9 | Current stable versions of the chosen stack | To do at kickoff | | |
| C10 | Marketing APIs (GA4 MP, Meta CAPI test events, feed specs) | To do at kickoff | | |
| C11 | `claude setup-token` gives a one-year subscription OAuth token (`CLAUDE_CODE_OAUTH_TOKEN`); macOS stores logins in the Keychain | Confirmed | | code.claude.com/docs/en/authentication |
| C12 | Usage-limit message includes the reset time (`You've hit your session limit · resets 3:45pm`); no documented auto-wait for `-p` (only interactive "Continue automatically at usage limit"), so the runner waits itself | Confirmed | | code.claude.com/docs/en/errors |
| C13 | `/goal` is restored on every resume route including `--resume <session id>` (≥ v2.1.239) | Confirmed | | code.claude.com/docs/en/goal |
| C14 | Runner Mac: `pmset autorestart 1`, sleep 0, automatic login, launchd service loaded | To do on the Mac | | local |

## Access checks
| Check | Command / method | Result | Date |
|---|---|---|---|
