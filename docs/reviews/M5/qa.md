# M5 QA report — money, trust, support

QA subagents, 4 Dec 2026, run in separate worktrees (m5-qa-a…d) against throwaway seeded DBs, 5 widths per convention. Tests only; defects routed to builders.

| Lane | Specs | Result | Defects |
|---|---|---|---|
| T5-20 finance (`@WF-028, 053, 054, 071, 099–103`) | `e2e/admin/wf-071-099-finance*.spec.ts`, `wf-100-103-finance-records`, `buyer/wf-028-invoices`, `supplier/wf-053-054-finance` (37 tests) | 106 passed, 75 failed (15 tests × 5 widths) before fixes → all pass after 4ba26cc, 6af6c55 (392 passed / 0 failed in the fix run) | 4 BLOCKING (record-invoice upload race, KPI `<li>`, label-in-name ×2) — fixed |
| T5-21 disputes (`@WF-072, 073, 105–109`) | `e2e/{buyer,supplier}/wf-105-dispute-intake`, `e2e/admin/wf-072-073-106-109-disputes{,-cron}` (15 tests) | 61 passed / 0 failed; 122/0 with `--repeat-each 2` | 1 should-fix (table at 1280) — fixed a6a34b1, bd6151c |
| T5-22 support (`@WF-077–084`, new ticket, search, supplier support) | `e2e/support/*` (45 tests) | 95 passed / 10 failed before fixes → 166 passed / 0 failed after 97f7c5f | 4 should-fix + 1 nit — fixed |
| T5-23/24 platform, impersonation, permission matrix, concurrency | `e2e/admin/wf-058, wf-074, wf-075`, `e2e/buyer/notifications-centre`, `e2e/supplier/wf-055-*`, `e2e/security/m5-*` (45 tests) | 77 passed / 7 failed before fixes → all pass after 2cba303, 863ae7f | 2 should-fix (audit actor filter, view-as reads) — fixed; no security defect; 2FA flake = environmental, test correct |
| T5-26 journeys `@J1 @J3 @J4` | `e2e/journeys/m5-j{1,3,4}-*.spec.ts` | J4 green; J1/J3 green after the finance axe fixes; M1–M4 journeys green | none new |
| T5-28 isolation | `e2e/support/permissions-cron.spec.ts` | 285 passed / 0 failed (`e2e/support e2e/security`) | test isolation hardened (c48e5a8) |
| Flake | `e2e/support/wf-079-ticket-detail.spec.ts` session-expired | 204 passed / 0 failed over 6 repeats (96d0ca5) | test race, not product |

Full builder run after the UX/a11y fixes: 2,004 passed, 2 failed (both flakes above, since fixed). Final confirmation is the T5-30 gate (`./scripts/verify.sh M5`).

QA: BLOCKING=0

## Post-merge re-check (c53b7fc)

QA subagent, 5 Dec 2026, on `chore/m5-post-merge` @ 2ebc098 (`git diff --stat c53b7fc HEAD`: docs only, so the app and tests equal the squash merge `c53b7fc`, PR #41). Tests only; no test or app file changed; no tests added (every acceptance item already had a real-API/DB test).

### Commands and counts
| Command | Result |
|---|---|
| `pnpm e2e --project=chromium-1280 <29 M5 specs>` (throwaway seeded DB via `scripts/e2e.mjs` → `scripts/with-db.mjs`, app built and started by `playwright.config.ts` webServer with `APP_ENV=test`; no `.env*` read) | 149 tests: **148 passed, 0 failed, 1 skipped** (1.5 m). Exit 0. Log `.local/qa-postmerge-m5.txt` |
| `pnpm e2e --project=chromium-375 --project=chromium-768 <same 29 specs>` (extra width check) | 298 tests: **205 passed, 0 failed, 93 skipped** (2.0 m). Exit 0. Log `.local/qa-postmerge-m5-narrow.txt` |
| `grep -nE "test\.skip\(\|test\.only\|\.fixme\|describe\.skip\|test\.fail"` over the 29 specs | no `.only`, `.fixme`, `describe.skip` or `test.fail`. Every `test.skip` is conditional: `REMOTE` (no DB/clock against a remote URL) or a project-name guard ("runs once" on chromium-1280, a 3-width set 375/768/1280, or the 320 px reflow test that runs only on chromium-375). None is unconditional |
| `grep` for `expect.soft`, `\|\| true`, swallowed catches, `expect.anything`, `toBeGreaterThanOrEqual(0)`, status arrays | 3 hits, all intentional: `security/m5-concurrency.spec.ts:178-179` (race: `[200,409]` / `[201,409,422]`, each branch then asserts the exact state strictly), `admin/wf-072-073-106-109-disputes.spec.ts:383` (`toBeTruthy` followed by 200/200/404 checks on the URL), `security/m5-permission-matrix.spec.ts:1731` (`.or()` between two permission-denied renderings; the API 403 is asserted separately) |
| `grep page.route / route.fulfill` | only error-state injections (500/401 for spec 10 error and session-expired states). No happy-path assertion runs on mocked data; fixtures write and read the real DB through Prisma |

The 1 skip at 1280 is `admin/wf-071-099-finance.spec.ts:597` (320 px reflow, chromium-375 only). The 93 skips at 375/768 are run-once tests guarded to chromium-1280 (they mutate shared DB state or are API-only matrices). These guards are the source of the 908 matrix skips in the full verify run.

### Coverage (acceptance items 1-10)
| # | Item | Spec file:line (all `@WF-` tagged, real API + DB) | Permission boundary asserted |
|---|---|---|---|
| 1 | Clearance eligible 3 days after confirmation; open dispute holds it | `e2e/admin/wf-071-099-finance-clearance.spec.ts:61` (exactly 72 h, 409 `not_yet`), `:105` (CRON-05 clock ±10 min), `:173` (predicate boundary), `:197` (dispute hold: 409 `blockedBy dispute`, resolve → release → clear), `:287`; `e2e/security/m5-concurrency.spec.ts:159`; `e2e/journeys/m5-j1-buyer.spec.ts:46` | `e2e/admin/wf-071-099-finance.spec.ts:658`, `:715` |
| 2 | Invoices, buyer and supplier | `e2e/buyer/wf-028-invoices.spec.ts:62`, `:128`, `:158`, `:180`; `e2e/supplier/wf-053-054-finance.spec.ts:196`, `:344`; `e2e/admin/wf-100-103-finance-records.spec.ts:61`, `:170`, `:255` | cross-company 404 `e2e/security/m5-permission-matrix.spec.ts:1488`, `:1573`; INV-05 403 `wf-028-invoices.spec.ts:158` |
| 3 | Supplier settlement ledger | `e2e/supplier/wf-053-054-finance.spec.ts:83`, `:196`, `:277`, `:393`; `e2e/journeys/m5-j3-supplier.spec.ts:57` | `wf-053-054-finance.spec.ts:277` (Sales/Logistics/Viewer 403), `:344` |
| 4 | Finance ops; > $50,000 needs a second, different Finance approver | `e2e/admin/wf-071-099-finance-two-person.spec.ts:38` (same user 409 `second_approver_required`, second user approves), `:163` (exactly $50,000.00 needs one); `e2e/admin/wf-071-099-finance.spec.ts:201`, `:352`, `:456`; `e2e/security/m5-concurrency.spec.ts:52`, `:83`, `:103` | `e2e/security/m5-permission-matrix.spec.ts:1736` (Ops/Disputes/Support 403), `:208` |
| 5 | Disputes intake → investigation → resolution, evidence, notifications | `e2e/buyer/wf-105-dispute-intake.spec.ts:47`, `:178`, `:276`; `e2e/supplier/wf-105-dispute-intake.spec.ts:39`, `:102`; `e2e/admin/wf-072-073-106-109-disputes.spec.ts:244` (assign → investigate → request info → resolve, evidence both sides, notices), `:564`; `e2e/admin/wf-072-073-106-109-disputes-cron.spec.ts:44`; `e2e/journeys/m5-j4-admin.spec.ts:90` | `wf-072-073-106-109-disputes.spec.ts:640`; `e2e/security/m5-permission-matrix.spec.ts:565`, `:1662` |
| 6 | Support tickets: assignment, SLA timers, KB | `e2e/support/wf-079-ticket-detail.spec.ts:60` (assign), `:153` (SLA pause/resume), `:207`, `:411` (KB panel); `e2e/support/wf-077-078-080-dashboard-list-queue.spec.ts:168` (SLA indicators), `:298` (queue assign); `e2e/support/permissions-cron.spec.ts:244` (CRON-07 SLA stamps); `e2e/support/wf-081-084-sla-kb-settings.spec.ts:18`, `:60`, `:99`; `e2e/journeys/m5-j4-admin.spec.ts:402` | `permissions-cron.spec.ts:48`, `:123`, `:223`; `wf-081-084-sla-kb-settings.spec.ts:47`, `:216`; `m5-permission-matrix.spec.ts:852` |
| 7 | Notification centre and preferences | `e2e/buyer/notifications-centre.spec.ts:70`, `:235` (NPREF-02 persists); `e2e/supplier/wf-055-notifications-settings.spec.ts:36`, `:101`, `:124` | `notifications-centre.spec.ts:199`; `wf-055-notifications-settings.spec.ts:101` (own notices only) |
| 8 | Admin dashboard KPIs from real queries | `e2e/admin/wf-058-dashboard.spec.ts:50` (tiles = ADASH-01 = DB counts), `:111` (new payment/dispute raises tile by one), `:143` | `wf-058-dashboard.spec.ts:166` (amounts masked for Operations), `:184` (Support 403); `m5-permission-matrix.spec.ts:1781` |
| 9 | Searchable audit logs | `e2e/admin/wf-074-audit.spec.ts:67` (entity, action, date, actor, JSON diff), `:133` | `wf-074-audit.spec.ts:171` (Verification scoped, Support denied, export Super Admin only); `m5-permission-matrix.spec.ts:1301` |
| 10 | Impersonation: Super Admin + Support only, read-only server-side, audit-logged | `e2e/security/m5-impersonation.spec.ts:86` (IMP-01: other staff 403, parties, guests 401), `:138` (every write 403 `impersonation_read_only`, nothing changes, `impersonation.started`/`ended` audit rows + AUD-01), `:291`, `:353`, `:401`; `e2e/admin/wf-071-099-finance-impersonation.spec.ts:40`, `:108`, `:138`, `:225`; `e2e/security/m5-permission-matrix.spec.ts:1940` | same tests (server-side 403 asserted on the API) |

### Findings
None. No blocking, should-fix or nit defects found in this re-check. Observation (not a defect): `docs/TEST_RESULTS.md` was not updated by this re-check; the counts above are the record.

QA: BLOCKING=0
