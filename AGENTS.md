# AGENTS.md

These are instructions for any AI coding agent working in this repository. Claude Code reads `CLAUDE.md`, which imports `docs/ORCHESTRATION.md`.

- Project rules, scope, statuses, security and the definition of done: `CLAUDE.md`
- Orchestration (CTO + specialists), the milestone cycle and autonomy rules: `docs/ORCHESTRATION.md`
- Agent roster: `docs/AGENT_REGISTRY.md`. Skills and tools: `docs/SKILLS_AND_TOOLS.md`
- Current state and next task: `docs/PROJECT_STATUS.md`, `docs/PROGRAM_STATE.json`
- The only verification gate: `./scripts/verify.sh <kickoff|M0..M6|all|ci>`
- Never: deploy to production, push to `main` or `develop`, read `.env*`, weaken tests or gates, or invent business rules.
