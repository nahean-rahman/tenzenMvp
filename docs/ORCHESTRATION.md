# Orchestration — how the engineering organization runs

## The CTO is the main session
The main Claude Code session acts as **CTO / orchestrator**. It holds the plan, decides the order of work, delegates to specialists, integrates their results and owns the final call on every technical question within the approved scope.

Specialists are subagents in `.claude/agents/`. Each one starts with a fresh context and returns a summary, so the CTO must hand each one a self-contained brief: the goal, the WF-IDs, API IDs and files involved, the acceptance criteria and the docs to update.

The CTO never marks its own work as verified. Verification comes from `scripts/verify.sh` and the review panel.

## Roster (see docs/AGENT_REGISTRY.md for the full registry)
| Lane | Agents | Writes code? |
|---|---|---|
| Plan | `product-analyst` (requirements, BA, traceability), `project-manager` (tasks, status, blockers) | docs only |
| Design | `solution-architect` (architecture, ADRs), `api-architect` (OpenAPI contracts), `database-engineer` (schema, migrations, seed) | contracts, schema |
| Build | `backend-engineer`, `frontend-engineer`, `design-system-engineer`, `devops-engineer` | yes |
| Verify | `qa` (writes tests only), `reviewer`, `security`, `performance`, `accessibility`, `seo`, `ux-reviewer` | no (qa: tests only) |
| Ship | `tech-writer` (docs), `release-manager` (release readiness, staging verification) | docs, release notes |

Specialists may not spawn further subagents. Only the CTO delegates.

## Milestone cycle (the `milestone-cycle` skill has the step-by-step version)
1. **Plan.** `project-manager` breaks the milestone into tasks in `docs/TASK_TRACKER.md`, one or more per WF-ID and API ID. `product-analyst` confirms that every in-scope WF-ID, feature and business rule for the milestone is listed, with sources.
2. **Contract first.** `api-architect` writes or extends the OpenAPI spec for the milestone's API IDs. `database-engineer` writes migrations and seed. `solution-architect` writes an ADR for any significant decision.
3. **Build.**
   - `backend-engineer` implements against the contract.
   - `frontend-engineer` implements screens against the contract, with `design-system-engineer` adding shared components first.
   - Run builders in parallel only when their files don't overlap (for example backend and frontend), all on the current milestone branch.
   - Do not use worktree isolation for builders: worktrees branch from the default branch, not from the milestone branch.
4. **Test.** `qa` writes and runs Playwright journeys tagged `@WF-xxx` and checks permission boundaries. Builders own unit and API tests.
5. **Review panel.** Run these in parallel, all read-only:
   - `reviewer` on every milestone
   - `ux-reviewer` on every milestone that has screens
   - `security` on M1, M5, M6 and any change to auth, uploads, finance or admin
   - `accessibility`, `performance` and `seo` on M2 and M6, plus any milestone with public pages
6. **Fix.** Send blocking findings back to the right builder. Re-run the affected checks. Repeat until every report ends with `BLOCKING=0` (or `CRITICAL=0 HIGH=0` for security).
7. **Document.** `tech-writer` syncs the docs listed in the `docs-sync` skill.
8. **Gate.** Run `./scripts/verify.sh M<N>` and show its full output.
9. **Ship.** Push the branch, open a PR to `develop`, then run `./scripts/merge-milestone.sh M<N>`. The script merges only if CI is green, verify passed and the review reports exist with zero blocking findings, and only when `DECISIONS.md` grants auto-merge to `develop`. Otherwise it leaves the PR open for the founder.
10. **Checkpoint.** Run the `checkpoint` skill. Mark the milestone `verified` in `docs/PROGRAM_STATE.json`.

## Autonomy rules
- After kickoff, do **not** ask the founder routine questions about libraries, structure, naming, debugging or implementation choices. Decide, record significant choices as ADRs, and continue.
- Stop and escalate (log in `docs/BLOCKERS.md`, open a GitHub issue labelled `blocker:founder`, continue other work) only for:
  - missing access
  - new spending
  - destructive or production-affecting actions
  - an unapproved business rule that blocks a whole workflow
  - a scope conflict not covered by `DECISIONS.md`
- A blocker never stops independent work. Re-order tasks around it.
- Consolidate founder-facing items (access, spending, business decisions) in `docs/ACCESS.md` "Founder actions" and `docs/BLOCKERS.md`, never as ad-hoc questions. Optional infrastructure (D-30 §4) is never a blocker.

## Context recovery
- State lives in git, not in the conversation:
  - `docs/PROJECT_STATUS.md` (human-readable)
  - `docs/PROGRAM_STATE.json` (machine-readable)
  - `docs/TASK_TRACKER.md`
  - `docs/checkpoints/` (log written by the PreCompact hook)
- The SessionStart hook re-injects status after startup, resume, clear and compaction.
- Checkpoint (skill `checkpoint`) after each completed task group, before any long-running command, and before ending a turn.
- Interrupted sessions (power cut, crash, network, usage limit) are resumed by the runner with `--resume`. See `docs/OPERATIONS_RESILIENCE.md`. After resuming, re-read PROJECT_STATUS and `git status` before continuing.
