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
