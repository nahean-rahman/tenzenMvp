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
