# Skills and tools registry
Owner: devops-engineer (via tooling-discovery). Remove the TEMPLATE marker only when this file holds real content (see the docs-sync skill).

## Provided by this kit
| Name | Type | Scope | Purpose | Source |
|---|---|---|---|---|
| tooling-discovery | skill | project | discover, evaluate, install and register tools | kit |
| milestone-cycle | skill | project | per-milestone delivery procedure | kit |
| checkpoint | skill | project | persist recoverable state | kit |
| docs-sync | skill | project | which docs to update for each change | kit |
| session-context | hook (SessionStart) | project | re-inject status after start, resume, clear and compaction | kit |
| guard-bash | hook (PreToolUse/Bash) | project | block production, destructive and secret-revealing commands | kit |
| guard-mcp | hook (PreToolUse/MCP) | project | infra MCP servers are read-only | kit |
| precompact-checkpoint | hook (PreCompact) | project | log a checkpoint before compaction | kit |
| vercel | MCP (http, OAuth) | project | read deployments, logs, docs | https://mcp.vercel.com |
| playwright | MCP (stdio) | project | browser automation for qa/ux | @playwright/mcp@0.0.85 (pinned, F3) |
| supervisor.sh + launchd agent | service (macOS) | runner Mac | always-on runner; restarts after power cuts and crashes | kit |
| session-outcome.mjs / reset-wait.mjs | scripts | project | classify session ends; wait for usage-limit resets | kit |
| tenzenctl.sh | CLI | runner Mac | founder control: status, pause, resume, unblock, token | kit |

## Installed at kickoff
| Name | Type | Version | Source | Trust tier | Scope | Purpose | Verified by (command → result) | Date |
|---|---|---|---|---|---|---|---|---|
| pnpm | CLI (Homebrew) | 12.23.0 | brew `pnpm` | official | machine | package manager (F1) | `pnpm --version` → 12.23.0 | 29 Nov 2026 |
| libpq (psql) | CLI (Homebrew) | keg-only | brew `libpq` | official | machine | PostgreSQL client (F1) | `brew install libpq` → installed | 29 Nov 2026 |
| shellcheck | CLI (Homebrew) | latest bottle | brew `shellcheck` | official | machine | lint shell scripts (F1) | `brew install shellcheck` → installed | 29 Nov 2026 |
| embedded-postgres | npm devDependency | pinned in pnpm-lock.yaml | npm | ≥100k weekly downloads (2.3M) | project | throwaway PostgreSQL server per test run, without Docker (`scripts/with-db.mjs`; ADR-013, no persistent local database) | `pnpm db:migrate:check` | 29 Nov 2026 |
| Playwright browsers | project | per `@playwright/test` | `pnpm exec playwright install chromium` | official | project | E2E tests | `pnpm e2e` | 29 Nov 2026 |

No Claude Code plugins or extra skills were installed (F4). Docker and a JDK are not used (F1).
