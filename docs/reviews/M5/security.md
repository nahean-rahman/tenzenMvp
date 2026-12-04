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
