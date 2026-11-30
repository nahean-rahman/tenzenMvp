---
name: milestone-cycle
description: Step-by-step procedure the CTO follows to deliver one Tenzen milestone (plan, contract, build, test, review panel, docs, verify, PR, merge, checkpoint). Use at the start of every milestone goal.
argument-hint: M<N>
---

# Deliver milestone $ARGUMENTS

Follow `docs/ORCHESTRATION.md`. Keep the conversation lean: delegate, then integrate the summaries.

1. **Resume.** Read `docs/PROJECT_STATUS.md`, `docs/PROGRAM_STATE.json` and `docs/TASK_TRACKER.md`. If $ARGUMENTS is partly done, continue from "Next task". If an earlier milestone shows `pr-open` but its PR is merged, re-run `./scripts/verify.sh <that M>` on develop and record it as `verified` in your branch.
2. **Branch.** `git switch develop && git pull`, then `git switch -c m<N>-<name>`, or switch to the existing branch.
3. **Scope.** Delegate to `product-analyst`: list the in-scope WF-IDs, features, business rules and APIs for $ARGUMENTS and flag gaps. Log gaps as blockers with defaults. Never invent.
4. **Plan.** Delegate to `project-manager`: create the tasks in TASK_TRACKER and set Next task.
5. **Contracts.** Delegate to `api-architect` (OpenAPI) and `database-engineer` (migrations and seed). Delegate to `solution-architect` for an ADR on any significant choice.
6. **Build.**
   - Delegate to `design-system-engineer` first if new shared components are needed.
   - Then delegate to `backend-engineer` and `frontend-engineer` in parallel where their files don't overlap.
   - Integrate their output, then run lint, typecheck and unit tests yourself.
7. **Test.** Delegate to `qa`. Fix blocking defects by delegating to the right builder.
8. **Review panel.** Run in parallel: `reviewer` and `ux-reviewer`, plus `security`, `accessibility`, `performance` and `seo` per ORCHESTRATION.md. Save each report to `docs/reviews/$ARGUMENTS/<agent>.md`. Loop on fixes until each report has zero blocking findings.
9. **Docs.** Delegate to `tech-writer` following the `docs-sync` skill.
10. **Gate.** Run `./scripts/verify.sh $ARGUMENTS` and show the full output. If it fails, fix and re-run. Never edit the gate to pass.
11. **Ship.**
    - `git push -u origin HEAD`
    - `gh pr create --base develop --fill`, adding links to the review reports
    - `./scripts/merge-milestone.sh $ARGUMENTS`
12. **Checkpoint.** Run the `checkpoint` skill with status `verified`, or `pr-open` if the merge was left to the founder.
