# Project status

- **Current milestone:** M1 Supply side — planning
- **Branch:** `m1-supply` (from `develop` @ `2ce13e9`)
- **Done:**
  - Kickoff approved; DECISIONS D-01..D-27, ADR-001..004
  - **M0 Foundations verified and merged** — PR #5 squash-merged into `develop` as `2ce13e9` by `./scripts/merge-milestone.sh M0` ("MERGE M0: MERGED PR #5 into develop", 30 Nov 2026)
    - Review panel `docs/reviews/M0/`: reviewer, security (CRITICAL=0 HIGH=0), ux-reviewer, accessibility, qa — all BLOCKING=0
    - Last fixes before merge: remote-safe e2e (`c251b8d`), JSON 404 for every method on unknown `/api` paths (`d620ec5`), merge script waits for checks to register (`33309f3`)
  - Staging (develop, `https://tenzen-mvp-git-develop-nahean-rahman-s-projects.vercel.app`, Vercel Authentication): deploy READY at `2ce13e9`; `/api/health` → `{"status":"ok","db":"ok","version":"2ce13e9"}`; `x-robots-tag: noindex, nofollow`; unauthenticated request → 302; unknown `/api` POST → 404 (checked 30 Nov 2026 03:13 UTC)
- **In progress:** M1 plan done (38 tasks T1-00..T1-37 in `docs/TASK_TRACKER.md`, batches A–H); batch A starting: contracts and schema
- **Next task:** Batch A — api-architect runs T1-02 (OpenAPI supplier side: SONB, SUP, TEAM incl. TEAM-07, VER, VPOL, CAT-02, PRD-01..16, HS-01..07, ADR-005 `version`/409, role fixes) then T1-03 (admin side + TSUP-* + Counts fix); in parallel database-engineer runs T1-04 (ADR-005 version columns + scope §4 gaps S1–S18 migration) then T1-05 (M1 seed), and design-system-engineer runs T1-06 (StatusTimeline, ConflictBanner, DocumentChecklist, FieldDiff)
- **Blockers:** B-45 staging email test mode (founder runs `scripts/ops/staging-email.sh`), B-46 support-only admin access (issue #3), B-24 lockout duration (issue #4), B-03 logo/contact details, B-44 local network vs vercel.app (workaround), B-47, B-48, B-02 accepted; B-04..B-43 proposed-rule defaults
- **Last verify:** `./scripts/verify.sh M0` PASS (8 checks, commit `33309f3`; lint, typecheck, unit 273, migrations, api 136, e2e 617 passed / 0 failed / 33 skipped, traceability, docs), 30 Nov 2026. PR #5 CI all green, including `e2e` against the preview (remote run `VERIFY M0: PASS`).
