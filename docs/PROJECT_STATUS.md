# Project status

- **Current milestone:** M0 Foundations — review panel in progress
- **Branch:** `m0-foundations` (pushed; PR to `develop` opens after the panel)
- **Done:**
  - Kickoff approved; DECISIONS D-01..D-26, ADR-001..004
  - Scaffold, CI, local embedded PG; full V1 schema + seed; design system + styleguide; shells; auth (staff TOTP, idle timeout, staff-portal refusal); uploads; notifications; QA fixes QA-01/02/04/07 (`d36d077`)
  - Staging provisioned (B-01 closed): Vercel Hobby `tenzen-mvp`, Neon free, private Blob; preview `239f840` READY, `/api/health` db ok
  - QA: 24/24 M0 screens Done, 30/30 M0 APIs Done; `trace-check M0` PASS
- **In progress:** review panel (reviewer, security, ux-reviewer; accessibility next) → reports in `docs/reviews/M0/`
- **Next task:** fix blocking review findings → `./scripts/verify.sh M0` → PR to develop → `./scripts/merge-milestone.sh M0` → confirm staging URL (develop) health
- **Blockers:** B-45 staging email test mode (founder runs `scripts/ops/staging-email.sh`), B-46 support-only admin access (issue #3), B-44 local network vs vercel.app (workaround), B-02 accepted; B-04..B-43 proposed-rule defaults
- **Last verify:** full M0 suite by fix agent at `d36d077`: lint/typecheck OK, unit 187, api 89, e2e 517 passed / 0 failed / 23 skipped (29 Nov 2026). `verify.sh M0` not yet run by CTO.
