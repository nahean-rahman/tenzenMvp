# Skills and tools registry
<!-- TEMPLATE -->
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
| playwright | MCP (stdio) | project | browser automation for qa/ux | @playwright/mcp |
| supervisor.sh + launchd agent | service (macOS) | runner Mac | always-on runner; restarts after power cuts and crashes | kit |
| session-outcome.mjs / reset-wait.mjs | scripts | project | classify session ends; wait for usage-limit resets | kit |
| tenzenctl.sh | CLI | runner Mac | founder control: status, pause, resume, unblock, token | kit |

## Installed at kickoff
| Name | Type | Version | Source | Trust tier | Scope | Purpose | Verified by (command → result) | Date |
|---|---|---|---|---|---|---|---|---|
