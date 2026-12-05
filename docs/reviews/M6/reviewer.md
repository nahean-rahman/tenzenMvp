# M6 reviewer report: Hardening and staging release

Reviewer: `reviewer` (independent, read-only), 5 Dec 2026. Branch `m6-hardening-staging` vs `develop` (62 commits, 220 files at review time). The reviewer checked code and tests directly and did not rely on the completion claims in TASK_TRACKER or TEST_RESULTS.

## What was checked
- **verify.sh:** the only change adds the Vercel bypass and skip-toolbar headers through a `${VAR:+…}` that the inner `bash -c` expands. The value is never printed and the `grep` assertions are unchanged. No step was removed, and the earlier milestones are still in the regression run. **Not weakened.**
- **Skips:** every added `test.skip` in `e2e/` replaces an older file-level `test.skip(REMOTE, NEEDS_STAFF_FIXTURE|NEEDS_DB)`. Local runs skip nothing new and remote runs skip less. No `.only`, no `.fixme`, no deleted tests.
- **Changed assertions:** reads moved from Prisma to the product APIs (AORD-02, PAY-09, ADSP-02, TKT-04, AUD-01, NTF-01) and are at least as strict. The J2 job check now uses the `rfq.expired` audit row (`496f5b2`), because RFQ-05 derives Expired at read time. The image URL tests moved from a regex to an exact `toBe`. One assertion was loosened (SF-1).
- **Test-support is not reachable in production:** `testSupportAllowed` requires APP_ENV test or staging and refuses VERCEL_ENV=production. It needs a secret of at least 32 characters compared in constant time, and answers 404 on any refusal. API tests cover production, a wrong secret and a short secret.
- **Journeys exercise the real workflow:** in TSUP mode every order, RFQ, quotation, dispute, ticket and settlement goes through the real UI or product API. The test-support API is used only for setup, for moving timestamps back (TSUP-07) and for two stored facts (TSUP-08). The cron jobs run on the real routes with `CRON_SECRET`.
- **Authorization and audit are intact:**
  - CRON-10 uses `cronRoute`.
  - The streamed exports check permissions and write the audit row before the stream starts.
  - The `FF_RELEASE_M5_MONEY_SUPPORT` removal only drops UI gating.
  - The 2FA session end and its audit row are one CTE.
- **No mocks and no hardcoded data** in shipped code paths.

## Findings
| ID | Severity | File:line | Issue | Fix |
|---|---|---|---|---|
| SF-1 | SHOULD-FIX | `apps/web/src/components/shell/shell.test.ts:241` | Loosened assertion: the exact ordered admin sidebar `toEqual` became `expect.arrayContaining`. | Restore the exact ordered list, M5 items included. |
| SF-2 | SHOULD-FIX | `e2e/journeys/trade.ts:39`, `e2e/staging-smoke/trade.spec.ts:49`, `.github/workflows/e2e-preview.yml` | D1 is not enforced: if TEST_SUPPORT_SECRET is missing, J1–J4 and the trade smokes skip and `verify.sh all` still passes. | Run `wf-coverage.mjs --strict` on the staging gate. |
| SF-3 | SHOULD-FIX | `docs/TRACEABILITY.md`, `docs/KNOWN_ISSUES.md` | Docs are not synced: there is no D1 staging status per WF-ID, and WF-123 has no remote test. | T6-23 / T6-24. |
| N-1 | NIT | `test-support-namespace.ts:47` | An order counts as owned through buyer **or** supplier, so a seed supplier's order could be aged. | Require both parties. |
| N-2 | NIT | `packages/shared/src/schemas/m6.ts:47` | Ageing a dispute can leave `resolved_at` earlier than `created_at`. | Add `created_at` and `investigation_started_at` to the allow-list. |
| N-3 | NIT | `admin-users.ts:248`, STL-10 | The export audit row records the count taken at export start. | Accept; document it. |
| N-4 | NIT | `e2e/journeys/trade.ts:55` | Remote `paced()` absorbs 429s, and the smokes check rendering only, at 1280. | State this in FINAL_HANDOVER. |

REVIEW: BLOCKING=0 SHOULD_FIX=3 NIT=4

## Fixes (T6-22)
| ID | State | Evidence |
|---|---|---|
| SF-1 | Fixed | `d813fa2`: the exact ordered admin sidebar assertion is restored. |
| SF-2 | Fixed | `38414f8`: when the e2e-preview staging gate runs `verify.sh all`, it then runs `wf-coverage.mjs --strict`. Only exact by-design width skips count as n/a, so harness skips still fail. Synthetic-report self-test: J1 with a width skip passes, J2 with a harness skip is flagged. |
| SF-3 | Addressed in T6-23 / T6-24 (docs sync, FINAL_HANDOVER). WF-123 now has remote coverage. | `a9316ba`: the forced-error route is served on staging only behind the test-support guard. |
| N-1 | Fixed | `19331ff` |
| N-2 | Fixed | `a41bcee` |
| N-3 | Accepted, documented in KNOWN_ISSUES (T6-23) | — |
| N-4 | FINAL_HANDOVER states it (T6-24) | — |

After fixes: REVIEW: BLOCKING=0 SHOULD_FIX=0 NIT=2 (N-3, N-4 documented)
