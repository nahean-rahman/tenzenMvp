# M5 reviewer report — money, trust, support

Reviewer: `reviewer` subagent, 4 Dec 2026. Scope: `git diff develop...m5-money-trust-support` (develop @ 9b64784, 551 files). Ran `pnpm typecheck` (pass), `pnpm test:unit` (1937 pass), targeted API tests (40 pass), route-permission vs OpenAPI `x-permission` comparison (all match), route vs contract path comparison (only SLA-03 has no route, by design).

## Checks out
Status machines match CLAUDE.md and scope §5; single writer per status with guarded update + audit row in the same transaction; BR-FIN-04 two-person rule (strictly > $50,000.00, frozen, 409, DB CHECK, tested); one clearance predicate shared by UI and SQL, re-checked under lock; impersonation write refusal + D13 masking; cross-tenant 404s; internal notes filtered; lock order order → payment → dispute → settlement; proposed rules behind off flags; no tests deleted / skipped / loosened, M0–M4 rewrites cite D1.

## Findings
1. **BLOCKING** — A payment held from `received` gets stuck if delivery is confirmed during the hold (`order-state/payment.ts:84-102, 192-201, 478-487`): release returns it to `received` with no `clearance_eligible_at`; order can never complete.
2. **BLOCKING** — M5 journeys @J1/@J3/@J4 missing; TRACEABILITY M5 rows `todo` with no evidence.
3. NON-BLOCKING (should-fix) — PAY-08 refund on a payment inside an unpaid settlement makes the settlement unfinishable (`finance/payments.ts:299`).
4. NON-BLOCKING (should-fix) — Escalation rule "reassign" leaves tickets Assigned with no assignee, out of every queue (`support/jobs.ts:213-218`).
5. NON-BLOCKING — Supplier can open a dispute on its own Draft / Pending Supplier Acceptance order (`dispute-access/index.ts:63,75`).
6. NON-BLOCKING — $50,000 rule avoidable by splitting settlements (`settlements.ts:275`).
7. NON-BLOCKING — TKT-05 links a related record without checking the ticket's company (`support/tickets.ts:366`).
8. Nit — `amountClaimedMinor` uncapped; stale M4 entries in `PENDING_ROUTES`.

BLOCKING=2

## Fixes (T5-28) — reviewer re-check

Re-checked 4 Dec 2026 at 7d256c2 by the `reviewer` subagent (targeted API suites: 8 files, 121/121 passed; test diff 24af895..HEAD checked — no test weakened).

| # | Status |
|---|---|
| R1 (BLOCKING) held payment stuck after confirmation | fixed in 66108bf (hold return point rebased to `pending_clearance`, `clearance_eligible_at` set, audit `payment.hold_from_status_changed`; API tests for Finance and dispute holds through Completed) |
| R2 (BLOCKING) journeys + traceability | tests half fixed in 13d71bb (`e2e/journeys/m5-j{1,3,4}-*.spec.ts`); docs half fixed in the T5-29 docs sync (1494358 … 144c70d) — `TRACE M5: PASS (screens 126/126, APIs 445/445)` |
| R3 refund inside unpaid settlement | fixed in afe768c |
| R4 reassign rule | fixed in 26338d4 (notify-only), B-30 updated |
| R5 supplier dispute on Draft/Pending | logged B-104 (BR-DSP-17 proposed) |
| R6 split settlements | logged B-103; `FF_SETTLEMENT_AGGREGATE_THRESHOLD` (off), BR-FIN-26 proposed |
| R7 TKT-05 related record company | fixed in 9fed53e |
| R8 claimed-amount cap / stale PENDING_ROUTES | cap logged B-105; PENDING_ROUTES fixed in 6dd2e91 |
| N1 (new, should-fix) AUD-01 lower-case pseudo-ids | fixed in 52d9bff / 85ee3be (raw OR upper-cased exact match; unit + API tests 30/30) |
| N2 (new, nit) streamed export error after first page | open, recorded in KNOWN_ISSUES |

Regression checks: `support/ticket-list-sql.ts` fully parameterised and scope-equivalent; streamed AUD-03 keeps auth, scope, masking and caps; focus fallback and DataTable `showFrom` sound.

BLOCKING=0
