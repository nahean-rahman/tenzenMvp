# Project status

- **Current milestone:** M0 Foundations (in progress)
- **Branch:** `m0-foundations` (PR to `develop` not yet opened; PR #1 `m0-kickoff` → develop is superseded by this branch)
- **Done:**
  - Kickoff approved; DECISIONS D-01..D-25, ADR-001..003 (`a929c44`)
  - Monorepo scaffold, local embedded Postgres, CI/security workflows, verify.config (`8d2f478`..`bc58105`); `verify.sh ci` PASS reported by devops agent
  - Feature inventory, business rules, roles & permissions, workflows (`6526b51`)
  - API inventory (387 ops) + OpenAPI 3.1 (`5ff6824`, `c72f301`)
- **In progress:** T0-04 full V1 schema + seed (database-engineer); T0-05 design system + styleguide WF-117–121, 125–128 (design-system-engineer)
- **Next task:** after T0-04 lands → T0-08 auth backend (Better Auth, staff TOTP, guards, audit, /api/v1/me, uploads, notifications), then T0-06/07/09 screens, T0-10 QA.
- **Blockers:** B-01 staging access (issue #2), B-02 GitHub Pro, B-03 logo/contact; B-04..B-43 proposed-rule defaults (non-blocking)
- **Last verify:** `./scripts/verify.sh ci` PASS (devops agent, commit 9b437f2, 29 Nov 2026). `verify.sh M0` not yet run.
