# Project status

- **Current milestone:** M1 Supply side — review panel
- **Branch:** `m1-supply` (from `develop` @ `2ce13e9`)
- **Done:**
  - Kickoff approved; DECISIONS D-01..D-27, ADR-001..004
  - **M0 Foundations verified and merged** — PR #5 squash-merged into `develop` as `2ce13e9` by `./scripts/merge-milestone.sh M0` ("MERGE M0: MERGED PR #5 into develop", 30 Nov 2026)
    - Review panel `docs/reviews/M0/`: reviewer, security (CRITICAL=0 HIGH=0), ux-reviewer, accessibility, qa — all BLOCKING=0
    - Last fixes before merge: remote-safe e2e (`c251b8d`), JSON 404 for every method on unknown `/api` paths (`d620ec5`), merge script waits for checks to register (`33309f3`)
  - Staging (develop, `https://tenzen-mvp-git-develop-nahean-rahman-s-projects.vercel.app`, Vercel Authentication): deploy READY at `2ce13e9`; `/api/health` → `{"status":"ok","db":"ok","version":"2ce13e9"}`; `x-robots-tag: noindex, nofollow`; unauthenticated request → 302; unknown `/api` POST → 404 (checked 30 Nov 2026 03:13 UTC)
- **M1 built (not yet merged):** contracts, migrations and seed (T1-02..05); 146 M1 APIs implemented (API tests 357/357); all 27 M1 screens with per-screen e2e; CSV import follows BR-PRD-18 (`d86b14b`); QA pass T1-31..33 (`4156731`, docs/reviews/M1/qa.md: 21 tests added, permission matrix 0 gaps, remote simulation 802 passed / 0 failed); QA blocker B1 (resubmitted case had no Start Review) fixed in `2d34f9d` — J3/J4 journey and verification e2e then 56 passed / 0 failed
- **In progress:** frontend fixing QA should-fix S1 (import image references), S2 (import warnings and product names), S3 (comment field labels); review panel running: reviewer, security (docs/reviews/M1/)
- **Next task:** when reviewer/security report, start ux-reviewer + accessibility on M1, route blocking findings to builders (T1-35), then tech-writer docs sync (T1-36), `./scripts/verify.sh M1`, PR to develop, `./scripts/merge-milestone.sh M1`
- **Blockers:** B-54 staging TEST_SUPPORT_SECRET + STAGING_CRON_SECRET (founder re-runs staging-secrets.sh, issue #6), B-45 staging email test mode (founder runs `scripts/ops/staging-email.sh`), B-46 support-only admin access (issue #3), B-24 lockout duration (issue #4), B-03 logo/contact details, B-44 local network vs vercel.app (workaround), B-47, B-48, B-02 accepted; B-04..B-43 proposed-rule defaults
- **Last verify:** `./scripts/verify.sh M1` FAIL at `9bb9a41` (QA run, 30 Nov 2026): lint, typecheck, unit 414, migrations, api 357, docs pass; e2e 1351 passed / 3 failed (journey at B1, since fixed) / 156 skipped; traceability 49/50 (WF-062). Previous: `./scripts/verify.sh M0` PASS at `33309f3`.
