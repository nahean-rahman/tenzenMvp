# M5 security review — money, trust, support

Reviewer: `security` subagent, 4 Dec 2026. Scope: `git diff develop...m5-money-trust-support` (develop @ 9b64784). Read-only code review of ~95 new `/api/v1` handlers, cron routes, state services, access modules, shared permission and upload code.

## Holds up
route() wrapper (origin/CSRF, staff 2FA, 30-min idle, permission, rate limit) on every new route; impersonation writes refused + `impersonation.write_refused`; D13 masking ANDed with staff key; IDOR → 404 for disputes, settlements, invoices, tickets, upload reads; upload attach is a guarded updateMany; internal notes filtered; two-person approval frozen at creation, row locked, same user → 409, DB CHECK distinct approvers; settlement totals server-side; refund caps; CSV formula-injection prefix, XLSX inline strings; audit search area-scoped + masked, no update/delete; notification templates allow-listed placeholders, HTML-escaped; settings per-key permission; cron Bearer secret constant-time, `now` only in dev/test; `invoice_document` PDF-only, nosniff; strictObject schemas.

## Findings
1. **HIGH** — FX-03 rate change lets one Finance user avoid the > $50,000 second approval (`finance/fx-rates.ts:50-85`, `finance/settlements.ts:250-262`). Fix: compute threshold USD from each order's stored `orders.fx_rate_to_usd`.
2. **MEDIUM** — Splitting a payout into batches under $50,000 avoids the second approval (`settlements.ts` create/approve). Rule decision → blocker + proposed rule behind a flag.
3. **MEDIUM** — Custom roles can grant `admin.staff.manage`, `admin.settings.roles`, `admin.settings.security`, `admin.users.reset_access` → escalation to Super Admin / impersonation (`permissions.ts:174-181`). Fix: refuse those keys (code + DB CHECK).
4. **LOW** — `IMPERSONATION_READ_KEYS` widening disables layer-2 for writes using those keys; add `assertWriteAllowed` in `markRead`, `markAllRead`, `updateNotificationPreferences`, `createMyTicket`, `replyMyTicket`.
5. **LOW** — Merged-ticket messages can cross a scoped staff member's category (`support/tickets.ts:482-497, 572-582`).
6. **LOW** — INV-04 accepts a currency not matching the order (`finance/invoices.ts:236-300`).
7. **LOW** — Payment receipt upload does not check purpose (behind off `FF_PAYMENT_RECEIPTS`, B-19).
8. **LOW (info)** — Second approver need not hold the Finance system role (B-15 default).

CRITICAL=0 HIGH=1

## Fixes (T5-28) — security re-check

Re-checked 4 Dec 2026 at 7d256c2 (via the reviewer re-check; targeted API suites 121/121).

| # | Status |
|---|---|
| S1 (HIGH) FX change avoids second approval | fixed in a71c817 — threshold at each order's frozen `fx_rate_to_usd` OR live rate (can only add approvals); tested with an absurd FX rate. Extra: B-102 `FF_FX_RATE_SANITY_BAND` (off) |
| S2 (MEDIUM) batch splitting | logged B-103; `FF_SETTLEMENT_AGGREGATE_THRESHOLD` (off), tested on/off |
| S3 (MEDIUM) custom roles grant access-granting keys | fixed in 0c814fc (+ DB CHECK migration 20261204100000) |
| S4 (LOW) view-as layer-3 write gate | fixed in d165d4d, 51a45a7 |
| S5 (LOW) merged messages cross category | fixed in 357645c |
| S6 (LOW) invoice currency mismatch | fixed in 9fe0282 |
| S7 (LOW) receipt upload purpose | open, accepted — behind off `FF_PAYMENT_RECEIPTS` (B-19); in KNOWN_ISSUES / SECURITY_AUDIT |
| S8 (LOW) second approver role | logged B-106 (BR-FIN-27 proposed) |

New: LOW — order `fx_rate_to_usd` is frozen from the FX-03 rate at submit, so a pre-planned extreme rate could still lower future orders' frozen USD value (audited `fx_rate.updated`; closed by B-102 if approved). LOW/info — AUD-01 lower-case ids (= reviewer N1), fixed in 85ee3be.

CRITICAL=0 HIGH=0

## Re-check after the T5-30 gate fixes (af69260, 3794051, 9a2b630)

The 2FA parallel-attempt fix (`af69260`) was reviewed read-only. The raw SQL is a Prisma tagged template, so every value is a bound parameter. Each session ended by the limit writes exactly one audit row: the DELETE and the INSERT are one statement (`... FROM ended`). The early `INVALID_TWO_FACTOR_COOKIE` answer cannot bypass the attempt limit and leaves the sign-in 2FA flow unchanged. The counter rows are keyed by UUIDv7 session ids, which are never reused, so a legitimate user cannot be locked out. The two frontend commits change nothing security-relevant.
- L-1 (low): if the single DELETE-and-audit statement fails, the answer is still 401, but the session row is kept and no audit row is written. Carried over to M6 as C6-7 (retry once and log the request id).
- L-2 (low): `rate_limits` rows are never purged. Carried over to M6 as C6-8 (scheduled purge).

CRITICAL=0 HIGH=0
