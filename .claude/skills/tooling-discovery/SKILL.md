---
name: tooling-discovery
description: Discover, evaluate, install and register the terminal tools, Claude Code plugins/skills and MCP servers the Tenzen build needs. Run during kickoff and whenever a new capability is required.
disable-model-invocation: false
---

# Tooling discovery, evaluation and installation

Goal: every capability the project needs is available, trusted, configured with the least privilege that works, and recorded in `docs/SKILLS_AND_TOOLS.md`. Nothing is installed silently.

## 1. Inventory what exists
Run these read-only commands and capture the versions:
- Version checks:
  ```
  claude --version
  git --version
  gh --version
  node -v
  corepack --version
  pnpm -v
  java -version
  docker --version
  psql --version
  vercel --version
  npx playwright --version
  jq --version
  ```
- `claude mcp list`, plus the plugins currently installed (`/plugin` → Installed).
- `.claude/agents/`, `.claude/skills/`, `.mcp.json`.

## 2. Required capability matrix
Fill the "Needed for" column from `docs/DECISIONS.md` (ADR-001 decides Java or not).

| Capability | Preferred source | Trust tier |
|---|---|---|
| Git + GitHub CLI | OS package manager / cli.github.com | official |
| Node LTS + pnpm (via corepack) | nodejs.org / corepack | official |
| JDK 21+ and Maven/Gradle wrapper (only if ADR-001 uses Spring Boot) | Eclipse Temurin / project wrapper | official |
| PostgreSQL client (optional; tests use a throwaway `embedded-postgres` server per run, no Docker and no persistent local database, ADR-013) | OS package manager | official |
| Vercel CLI | `npm i -g vercel` | official |
| Playwright + browsers | `pnpm dlx playwright install --with-deps` | official |
| Lint/format/typecheck, OpenAPI tooling, test runners | project devDependencies (lockfile) | pinned in repo |
| Security scanners (audit, secret scan, CodeQL) | package manager / GitHub Actions | official |
| Lighthouse / axe | npm packages via devDependencies | official |
| Vercel MCP `https://mcp.vercel.com` (OAuth) | Vercel docs | official, **guarded by hook** |
| Playwright MCP `@playwright/mcp` | Microsoft | official |
| GitHub MCP (optional; `gh` CLI usually suffices) | GitHub | official |
| Neon MCP / Sentry MCP (optional; Sentry itself is deferred by D-30) | vendor docs | official, verify URL in vendor docs first |
| Claude Code plugins/skills | `/plugin marketplace add anthropics/claude-plugins-official`, then browse | official marketplace first |

## 3. Evaluate before installing (anything not "official")
For each candidate, record:
- source URL and publisher
- maintenance (last release, open issues)
- license
- what permissions or tools it gets
- network access
- whether it runs code at session start (hooks, MCP)

Read the plugin's or skill's files before enabling it. Reject candidates that are unmaintained, unverifiable, request broad credentials, or duplicate an existing capability.

## 4. Install
- Prefer project-scoped, version-pinned installs: devDependencies with a lockfile, `.mcp.json` (project scope), and plugins enabled at project level.
- MCP secrets are referenced as `${VAR}` in `.mcp.json`, never written literally. OAuth servers (Vercel) need the founder to run `/mcp` once interactively, so list that as a kickoff action for the founder.
- Machine-level tools: install with the OS package manager only if the founder approved terminal installs in kickoff. Otherwise list the exact commands in `docs/ENVIRONMENT_SETUP.md` and record a blocker.

## 5. Verify and register
- Run a smoke check for each tool, for example `vercel whoami`, `gh auth status`, `npx playwright --version`, or `claude mcp list` showing a connected status.
- Update `docs/SKILLS_AND_TOOLS.md` with: name, type (CLI/MCP/plugin/skill/agent), version, source, trust tier, scope, purpose, configured by, verification command and result, date.
- Update `docs/AGENT_REGISTRY.md` if agents were added or changed.
- Commit with `chore(tooling): …`.
