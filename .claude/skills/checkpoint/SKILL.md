---
name: checkpoint
description: Save recoverable project state (status, tasks, program state, blockers) to git so any new session can resume. Use after each task group, before long-running commands, before ending a turn, and when context is getting large.
argument-hint: "[milestone status note]"
---

# Checkpoint

1. Update `docs/PROJECT_STATUS.md` with these sections:
   - Current milestone and branch
   - Done (with commit SHAs)
   - In progress
   - **Next task**: one concrete, executable step
   - Blockers (B-IDs)
   - Last verify result: command, PASS/FAIL, date
2. Update task statuses in `docs/TASK_TRACKER.md`.
3. Update `docs/PROGRAM_STATE.json` with `node scripts/program.mjs set <M> <status> [note]`. The status is one of `pending`, `in_progress`, `pr-open`, `verified` or `blocked`.
4. Add any new blockers to `docs/BLOCKERS.md`. For founder blockers, also run `gh issue create --label blocker:founder`.
5. Commit: `git add docs && git commit -m "chore(checkpoint): <milestone> <short note>"`. Push the milestone branch.

Never record secrets. Never claim a test passed unless it ran in this session; quote the command.
