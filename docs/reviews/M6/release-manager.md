# M6 release-manager report: Hardening and staging release

Reviewer: `release-manager` subagent (read-only), 5 Dec 2026, branch `m6-hardening-staging` at HEAD `1b7c769`, PR #46 into `develop`. I checked each claim myself with `gh`, `git`, `vercel inspect --logs` (build-log lines only) or by reading the source. No secrets were printed and no artifacts were downloaded. Saved by the CTO.

**Verdict:** M6 may merge to `develop`. No finding blocks the staging release. The docs had five stale citations (SF-1…SF-5), and each understated the evidence rather than overstating it; they were fixed in the commit that saved this report. The release is complete only after the post-merge steps below.

## 1. Staging gate: e2e-preview run 47521248247 (checked)
- **Run:** event `deployment_status`, head `ffffa5a`, conclusion `success`. The deployment tested (`tenzen-5qgdz4t4y…vercel.app`) was built from `m6-hardening-staging` @ `ffffa5a`.
- **verify.sh:** `passed: e2e traceability docs staging-noindex staging-health`, then `VERIFY all: PASS (5 checks, commit ffffa5a)`.
- **Playwright:** 1866 passed, 2 flaky, 2742 skipped, 0 failed.
- **wf-coverage `--strict`:** J1 6/6, J2 3/3, J3 6/6, J4 9/9, each with 0 skipped and 0 failed. `In-scope WF-IDs with zero passed tests (0): none`. `Journeys not fully passed (D1: zero skipped) (0): none`.
- **Secrets:** redaction replaced 5 copies of the bypass value; `artifact secret scan: 4 secret(s) checked, 0 hit(s)`; the upload completed.
- **Code coverage:** `git diff --stat ffffa5a HEAD` touches only docs and CHANGELOG, so this run tested the HEAD code.
- **Earlier run 47505419563** (`ba9ee71`): its verify step passed, but its CI conclusion was `failure` at the secret-scan step, and that is the reason for `ffffa5a`. It counts as history only.

## 2. Lighthouse: run 47521248246 (checked)
Event `deployment_status`, head `ffffa5a`, `success`, `LIGHTHOUSE GATE: PASS`. Mobile, median of 3:

| Page | Perf | A11y | Gate |
|---|---|---|---|
| home | 100 | 100 | pass |
| search `/search?q=jute` | 97 | 100 | pass |
| product PRD-5203 | 98 | 100 | pass |
| buyer `/buyer` | 99 | 100 | pass |
| supplier | 100 | 100 | pass |
| admin | 96 | 100 | pass |

SEO scores of 54–69 are informational: staging is noindex.

## 3. Local gate (checked)
- **Result:** `.local/verify-m6-ffffa5a.log` reads `passed: lint typecheck unit migrations api e2e traceability docs` / `failed: none` / `VERIFY M6: PASS (8 checks, commit d11f1f9)`.
- **Counts in the log:** unit 1974/1974, API 1372/1372, e2e 3599 passed, `TRACE M6: PASS (… screens 126/126 done, APIs 448/448 done)`, `DOCS m6: PASS (44 required docs)`.
- **Coverage:** `git diff --stat d11f1f9 HEAD` shows docs only. `ffffa5a` is an ancestor of `d11f1f9`, so every code commit is covered.

## 4. Review panel (checked)
| Report | Summary line |
|---|---|
| reviewer | `REVIEW: BLOCKING=0 SHOULD_FIX=0 NIT=2` |
| ux-reviewer | `UX: BLOCKING=0 SHOULD_FIX=0 NIT=1` |
| accessibility | `A11Y: BLOCKING=0 SHOULD_FIX=0 NIT=1` |
| performance | `PERF: BLOCKING=0 SHOULD_FIX=0 NIT=1` |
| seo | `SEO: BLOCKING=0 SHOULD_FIX=0 NIT=3` |
| qa | `QA: BLOCKING=0` |
| security | `SECURITY: CRITICAL=0 HIGH=0 MEDIUM=1 LOW=1`. S6-1R (medium) and S6-4 (low) are founder items under B-109. |

## 5. Staging deployment (checked)
- **Staging URL:** DECISIONS D-26 names the Preview branch URL of `develop`. `origin/develop` is at `c53b7fc` (M5), so staging serves M6 only after this merge.
- **Production refused:** `scripts/vercel-build.sh` refuses `VERCEL_ENV=production`, any `VERCEL_ENV` other than `preview`, and any `APP_ENV` other than `staging`.
- **The merge is the release action.** Vercel builds `develop` as a Preview (migrate, seed, renditions backfill, build). The `deployment_status` workflows then run against it, and the develop e2e-preview job runs `verify.sh all` with strict coverage once M6 is `verified`. `merge-milestone.sh` commits that before the squash.
- **Migrations and seed:** `packages/db/prisma/migrations` holds 26 migrations, the newest `20261205100000_m6_payments_cleared_at_idx`. The build log of deployment `tenzen-5qgdz4t4y` (`ffffa5a`) shows:
  - `26 migrations found`, then `No pending migrations to apply.`
  - `seed: fictional sample data (docs/spec/11), APP_ENV=staging` and `seed: users 46`
  - `Deployment completed`

  All 26 are applied on the shared staging database.

**Post-merge steps (CTO / devops / founder):**
1. Run `vercel inspect --logs` on the `develop` deployment. Expect branch `develop`, no pending migrations, the seed counts, the renditions backfill start/done lines, and `Deployment completed`.
2. The `develop` e2e-preview run must show `verify.sh target: all` and `VERIFY all: PASS (5 checks, commit <merge sha>)`, with strict coverage J1–J4 at zero skips and 0 WF-IDs without a pass, and a secret scan with 0 hits.
3. The `develop` lighthouse-staging run must show `LIGHTHOUSE GATE: PASS`.
4. Founder, B-109 follow-up (b): rotate the test-support, cron and seed secrets again, redeploy `develop`, then repeat steps 2–3.
5. Remove `rate-limits-purge` from `PENDING_ROUTES` and update the `feature-flags.test.ts` pin.
6. Rebase or close PR #42 (`chore/m5-post-merge`). Do not merge it as it stands.

## 6. Noindex and no real side effects (checked in code)
- **Noindex:**
  - `scripts/verify.sh` `staging-noindex` requires the X-Robots-Tag noindex header **and** a robots.txt `Disallow: /` line. `staging-health` requires `"db":"ok"`. Both passed in 47521248247.
  - `env.ts` forces `ROBOTS_NOINDEX=true` outside production.
- **Environment guards:**
  - `MARKETING_MODE=live` throws unless `APP_ENV=production`.
  - `APP_ENV=production` throws unless `VERCEL_ENV=production`.
  - `TEST_SUPPORT_SECRET` is refused in production.
- **Email (B-45):** staging without `EMAIL_SANDBOX_REDIRECT` selects the outbox driver, which stores mail and sends nothing.
- **Payments (D-24):** tracking records only. There is no Stripe, PayPal or Resend SDK dependency.
- **Pixels and feeds (D-11):** none. There are no gtag, GTM or fbq references.

## 7. FINAL_HANDOVER, RELEASE_CHECKLIST, KNOWN_ISSUES
I recomputed the counts:
- TRACEABILITY: 132 WF rows, 126 Done and 6 todo (deferred).
- WIREFRAME_INVENTORY: 132 rows (120 in, 5 tracking-only, 1 manual, 6 deferred), with 132 wireframe files.
- API_INVENTORY: 448 rows, all done, matching 448 `operationId`s in `docs/api/openapi.yaml`.

These match FINAL_HANDOVER. The handover has the URLs, the test-account location without passwords, real counts, known issues, blockers and an explicit production-readiness assessment ("not production-ready", 15 gaps).

### Should fix (stale citations; all fixed in the commit that saved this report)
- **SF-1:** headline gate run is 47521248247 (`ffffa5a`) instead of 47505419563.
- **SF-2:** local gate is `d11f1f9`, and the "unit/API not re-run after `325f90b`" caveat is dropped.
- **SF-3:** migration `20261205100000` is marked applied, citing deployment `tenzen-5qgdz4t4y`.
- **SF-4:** Lighthouse headline is run 47521248246.
- **SF-5:** removed the "confirmation pending" text and fixed the counts-table header.
- **SF-6 (governance, nit; founder):** B-02 says "GitHub Pro not active" and B-82 says Pro is active. DECISIONS also lists GitHub Pro spend, which conflicts with D-26 (free tiers). These need reconciling, and branch protection needs a decision.

## 8. PR #46 (checked)
- Status: `OPEN`, base `develop`, `MERGEABLE`.
- Checks at review time: Vercel, bundle-budget, osv-scanner, pnpm-audit and secrets passed; verify and lighthouse were pending.
- `merge-milestone.sh` watches every check and re-runs `verify.sh M6` locally, so any failure means no merge.

## 9. Hard limits and blockers (checked)
- **`main` is untouched:** `origin/main` has one commit, `5c0bf49 Initial commit`. PR #46 targets `develop`.
- **Production:** refused by the build and env guards. I did not list Vercel production deployments, because the guard hook blocks any command that names production.
- **Auto-merge into `develop`:** granted in DECISIONS.
- **Open blockers:**
  - B-109 steps 3–4 (S6-1R medium, S6-4 low): not a staging blocker. I recommend the founder review the `audit_logs` rows (`test_support.%`, `example.test` staff since 29 Nov) before sign-off.
  - B-83 (no scheduled staging cron): a known gap, and not one of the founder's M6 criteria.
  - B-45 and B-54: production items.
  - B-02: governance.
  - B-44: tooling.
  - B-107 and B-108: D1 has been adopted and the gate applies it.
  - Proposed business-rule blockers: behind flags that are off, enforced by `staging-flags`.

  None blocks the staging release.

## Release criteria scorecard
| Criterion | Status |
|---|---|
| `develop` deployed to the staging URL via CI | Done by the merge (Vercel Preview plus `deployment_status` workflows). Confirm with post-merge steps 1–3 |
| Migrations and fictional seed on the staging DB | Met: 26/26 applied, seed logged |
| `verify.sh all --base-url` passes, with J1–J4 | Met on the M6 preview at `ffffa5a` (47521248247). Re-run on `develop` after the merge |
| Lighthouse perf ≥85, a11y ≥95 | Met (47521248246) |
| No open high or critical security findings | Met (`CRITICAL=0 HIGH=0`) |
| Noindex; no real email, payments or pixels | Met |
| FINAL_HANDOVER content | Met |

RELEASE: READY BLOCKING=0
