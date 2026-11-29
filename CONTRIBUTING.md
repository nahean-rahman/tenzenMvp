# Contributing

- **Branches:**
  - `main` is founder-only.
  - `develop` is the integration branch and deploys to staging.
  - Milestone branches are named `m<N>-<name>`.
  - Fix branches are named `fix/<id>-<slug>`.
- **Commits:** Conventional Commits, for example `feat(rfq): add quotation comparison API (API-RFQ-07, WF-018)`. Reference the WF, API or task IDs.
- **PRs:** target `develop`. Fill in the PR template. CI must be green. Merging happens via `./scripts/merge-milestone.sh` (agents) or the founder.
- **Definition of done:** see `CLAUDE.md`. Update docs in the same PR (see `.claude/skills/docs-sync/SKILL.md`).
- **Tests:** tag Playwright tests `@WF-xxx` and `@J<n>`. Never skip or weaken tests to get green.
- **Secrets:** never commit them. `.env.example` lists names only.
