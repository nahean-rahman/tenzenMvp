# M6 QA report — hardening and staging release

QA subagent, 5 Dec 2026, on `m6-hardening-staging` @ `ffffa5a`. Read-only review of evidence plus small targeted checks; no test or app file changed, no tests added, no workflow artifacts downloaded, no `.env*` read. The full local e2e suite was not re-run here (the CTO ran it this session; cited below as CTO-run evidence).

| Lane | Evidence | Result | Defects |
|---|---|---|---|
| Staging gate (T6-22/23) | GitHub Actions run 47505419563, `e2e-preview`, head `ba9ee71`, against the m6 staging deployment (`gh run view 47505419563 --log`, checked by QA) | `VERIFY all: PASS (5 checks, commit ba9ee71)`: e2e, traceability, docs, staging-noindex, staging-health. Playwright **1867 passed, 0 failed, 1 flaky, 2742 skipped** (2.5 h, 5 widths). `TRACE all: PASS (wireframe files=132, screens 126/126 done, APIs 448/448 done)`, `DOCS all: PASS (44 required docs)` | 1 CI defect (secret scan), found and fixed (below); 1 recurring test flake (should-fix) |
| D1 coverage (`scripts/wf-coverage.mjs --strict`, same run) | 4610 tests in results.json | J1 6/6, J2 3/3, J3 6/6, J4 9/9 (ran/passed; 0 skipped, 0 failed). In-scope WF-IDs: 126; deferred: 6 (WF-092, WF-093, WF-094, WF-096, WF-097, WF-104). **In-scope WF-IDs with zero passed tests (0): none. Journeys not fully passed (D1: zero skipped) (0): none** | none |
| Follow-up gate | run 47521248247, `e2e-preview`, head `ffffa5a` | **in progress** at the time of writing (started 12:44 UTC; suite step running, scan/upload pending). No result yet | — |
| Local gate (CTO-run, this session) | `./scripts/verify.sh M6` | `VERIFY M6: PASS (8 checks, commit 58e411c)`: unit 1974, API 1372, e2e 3594 passed / 0 failed, TRACE M6 126/126 screens and 448/448 APIs, DOCS PASS. No M6 verify log exists under `.local/` (newest logs there are M4/M5), so the figure is the CTO's session output, not a file QA could re-read | — |
| Test integrity (M6 diff) | `git diff develop...HEAD -- e2e tests 'packages/**/*.test.ts' 'apps/**/*.test.ts'` (124 files, +5708 / −1479) | clean, see below | none |
| Post-gate targeted checks (QA-run) | `pnpm exec eslint --max-warnings 0` on the files changed after `58e411c` (inquiry-modal.tsx, wf-006-007 spec, supplier helpers, wf-050 spec, m4-fulfilment, playwright.config.ts, redact-artifact-secrets.mjs, wf-coverage.mjs); `pnpm --filter @tenzen/web typecheck`; `pnpm exec tsc -p tsconfig.json --noEmit` | LINT_OK, WEB_TC_OK, ROOT_TC_OK | none |

## Staging gate detail (run 47505419563)

- Step conclusions: "Milestone suite … plus regression" **success** (includes `verify.sh all` and `wf-coverage.mjs --strict`); "Scan the report for secrets before upload (security review M6 S6-1)" **failure**; upload-artifact **skipped**.
- The scan reported `artifact path 'playwright-report' contains the value of VERCEL_AUTOMATION_BYPASS_SECRET` (`4 secret(s) checked, 1 hit(s)`): the bypass header appeared inside a failed attempt's error text in the report. The scan did its job and the upload never happened.
- **CI defect, found and fixed (not a product defect):** `ffffa5a` "fix(ci): redact secrets in the remote e2e report before the scan; no HTML report remotely (S6-1 follow-up)" adds `scripts/ci/redact-artifact-secrets.mjs`, runs it in `.github/workflows/e2e-preview.yml` before the scan, and makes `playwright.config.ts` skip the HTML reporter when `PLAYWRIGHT_BASE_URL` is set (`process.env.CI && !baseURL`). The HTML reporter embeds error text as compressed data that the scan cannot read. Confirmation is pending gate run 47521248247.
- Flaky (passed on retry): `[chromium-1280] e2e/design-system/upload.spec.ts:79 @WF-120 browse button is keyboard operable and drag-drop zone exists`, at `page.waitForEvent("filechooser")`. The same test was flaky in run 47440649595 (TEST_RESULTS row for `277b651`).
- Journey width accounting: J1 = m2-discovery + m5-j1 at 375/768/1280 (6); J2 = m3-rfq-award:134 at 375/1280 plus :466 (CRON expiry, API-level) at 1280 (3); J3 = m1-supply + m5-j3 at 3 widths (6); J4 = m1-supply + two m5-j4 tests at 3 widths (9). Every journey skip in the log (chromium-390, chromium-1440, J2 at 768, :466 at 375/390/768/1440) matches a width guard. None is a `NEEDS_*` harness skip.

## Test-integrity audit (M6 diff)

| Check | Result |
|---|---|
| `.only(`, `.fixme`, `describe.skip`, `test.fail` added | none |
| Unconditional `test.skip` | none. Every added skip is conditional |
| `expect.soft`, `\|\| true`, `toBeGreaterThanOrEqual(0)` | none |
| Swallowed catches | 3, all in cleanup paths, none in an assertion: `e2e/auth/staff-api.ts` TSUP-04 reset `.catch(() => null)` (the failure feeds a retry pass via `res?.status() !== 200`), `e2e/journeys/trade.ts` `ctx.dispose().catch(() => undefined)`, `e2e/staging-smoke/harness.ts` smoke reset `.catch(() => null)` |
| Removed vs added `expect(` lines | −224 / +742. QA spot-checked the 188 removed lines that were not re-added verbatim: they are rewritten DB reads replaced by product-API reads that work in both modes. Examples: `auditRows("order.cancelled")` → `auditCount(page, "order.cancelled", …).toBe(1)`; `noticesFor(...)` → `notices(buyerApi, …).toHaveLength(1)`; `rfq.expired` DB status → `rfqStatus(...) === "expired"` + `expiredByJob` audit check + buyer-view JSON; hard-coded `"$2,500.00"` → `totalText(fin, o.publicId)`; `tzIdleWarning` URL check → `openWithIdleWarning(...)`. None of the checks QA sampled was weakened |

Classification of the added conditional skips:
- **Harness availability (remote-only):** `!STAFF_FIXTURE_AVAILABLE` / `NEEDS_STAFF_FIXTURE`, `!FIXTURE_ACCOUNTS_AVAILABLE` / `NEEDS_FIXTURE_ACCOUNT`, `!TRADE_RUNNABLE` / `NEEDS_TRADE_HARNESS`, `!TSUP_AVAILABLE` / `NEEDS_TSUP_SMOKE`, `REMOTE && !TSUP_AVAILABLE` / `NEEDS_TSUP`. These **replace** the blanket describe-level `test.skip(REMOTE, NEEDS_STAFF_FIXTURE / NEEDS_TRADE_FIXTURES / NEEDS_TEST_CLOCK)` from M5, so more tests now run remotely. Locally they are always true, so the local path is unchanged.
- **REMOTE guard:** per-test `test.skip(REMOTE, NEEDS_DB)` for tests that read Prisma directly or need the `now` test clock. Before M6 these were covered by the blanket describe skips.
- **By-design width/once guards:** "journey runs at 375, 768 and 1280 px", "journey runs at 375 and 1280 px", "M5 journeys run at 375, 768 and 1280", "API-level step: one width is enough", "staging smoke runs at … only".
- **`BY_DESIGN_SKIP` in `scripts/wf-coverage.mjs`:** this counts as `na` only a skip whose reasons **all** match one of 5 exact regexes (the width/once strings above, plus "the order jobs are global: one run at a time"). Any `NEEDS_*` reason, a missing test-support secret above all, stays `skipped`, and `--strict` exits 1 when a journey has `skipped > 0` or an in-scope WF-ID has 0 passed. The `na` bucket does not hide harness skips. In run 47505419563 every journey had skipped = 0 under these rules.

## Defects found and fixed during M6 QA (confirmed in `git log`, all ancestors of HEAD)

| Commit | Area | Kind | Severity at discovery |
|---|---|---|---|
| `9c7817f` fix(inquiry): close check reads the form's change in the same commit (WF-006) | Inquiry modal closed with no "Discard this inquiry?" prompt on Esc right after typing (staging run 47467515090, chromium-375; flaky at 768 in 47466373246) | product | blocking, fixed; new test wf-006 :536. Covered by the staging gate at `ba9ee71` (WF-006 89/89 passed) |
| `4ff6e58` + `a341750` (WF-078) | Ticket category scope compared under the wrong key in list scopes/filters; seed TKT-8745 pinned in Verification's list | product + test | should-fix, fixed |
| `36b1c4c` fix(a11y): make the page inert while a Select list is open | WF-074 axe `aria-hidden-focus` | product | blocking (a11y), fixed |
| `807df4e` fix(ux): long names and emails no longer widen admin and support tables at 1280 (T6-22) | WF-059 user table 962 px in 958 px at 1280 on staging data | product | should-fix, fixed |
| `427d80a`, `18bb97d`, `4ff26d5` | Remote runs: 429 auth rate limit on the shared runner IP (pacing across workers), WF-057 idle warning on a deployed app (page clock instead of APP_ENV=test hooks), WF-002 public-read page budget pacing | test harness | test-only, fixed |
| `d53f660` test(e2e): wait for UPL-02 complete before the order document upload message | m4-fulfilment / wf-050 upload race | test harness | test-only, fixed |
| `ffffa5a` (CI) | Secret scan hit in the remote report, see above | CI | fixed, confirmation pending in run 47521248247 |

## Remote harness notes

- **TSUP-03** (`POST /api/test-support/fixtures`) creates `[TEST]`, `example.test` fixtures in a per-test namespace. **TSUP-04** (`/fixtures/reset`) removes them newest-first with a second pass for rows that are still referenced; staff namespaces are released after trade namespaces. **TSUP-07** (`/age`) ages only namespace-owned rows. **TSUP-08** (`/facts`) returns stored facts that no product API shows, for namespace-owned orders only. All of these return 404 without the secret header or outside APP_ENV test|staging, so they never run in production.
- **Namespace reset:** cleanup is asserted so that the next remote run starts clean (D1). TEST_RESULTS row `02829ab` shows no fixture user left behind.
- **No clock on staging:** in TSUP mode, time moves by ageing the test's own rows (TSUP-07) and calling the real cron routes at real time with CRON_SECRET. The `now` test clock is used only in local DB mode (APP_ENV=test). Tests that truly need the clock or Prisma keep the per-test `REMOTE, NEEDS_DB` guard and run in the local gate.

## Open items (non-blocking)

1. **Should-fix (QA lane):** the `@WF-120` upload `filechooser` test at chromium-1280 is a recurring flake (runs 47440649595 and 47505419563). It passed on retry both times; the test is not weakened. Track it for a follow-up stabilisation.
2. **Evidence gap, not a defect:** the commits after the CTO's local gate at `58e411c` (`9c7817f` app, `d53f660` tests, `325f90b` deps/lockfile, `ffffa5a` CI/config) have not been through a local `verify.sh M6`. The staging gate at `ba9ee71` covers `9c7817f` and `d53f660` for e2e, trace and docs. QA's lint and typecheck on the changed files passed. Unit and API suites were not re-run after `325f90b` (minimatch 11.0.10). Run 47521248247 at `ffffa5a` should finish green before the merge.
3. `docs/TEST_RESULTS.md` has no row for run 47505419563 yet. Tech-writer/CTO should add it (1867 / 0 / 1 flaky / 2742 skipped; secret-scan step failed, fixed in `ffffa5a`).

QA: BLOCKING=0
