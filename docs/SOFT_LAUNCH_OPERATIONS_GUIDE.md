# Soft-launch operations guide

Owner: operations lead (founder until named). Written 18 Dec 2026 for the controlled soft launch on https://app.tenzen.shop. Routes, API IDs and roles come from the operations map verified in the product-docs review (18 Dec 2026) against `docs/API_INVENTORY.md` and the route tree under `apps/web/src/app`. Flag-dependent behaviour assumes the D-32 production list (PR #70, merged 18 Dec 2026, founder signature pending); check `https://app.tenzen.shop/api/v1/config` `.features` if in doubt.

**Payment model:** this guide is written for **Model A** (the lead's recommendation, pending founder decision 1): the buyer pays the supplier directly by bank transfer outside Tenzen; Finance records and verifies; Tenzen never holds, pays out or refunds money. If the founder chooses Model B, §8 must be rewritten before launch.

Conventions: "human" = a person acts in the console; "automated" = a job or rule does it. Staff roles: `super_admin`, `verification`, `moderator`, `operations`, `finance`, `disputes`, `support`. Company roles: buyer `owner` / `manager` / `viewer`; supplier `owner` / `manager` / `sales` / `logistics` / `finance` / `viewer`. Every state change writes an audit row, visible at `/admin/audit`.

## 1. Admin access and 2FA
- **First Super Admin:** created once with `db:bootstrap:admin` (runbook §10), then reset password at `/auth/forgot`, sign in at `/admin/sign-in`, enrol TOTP. Keep backup codes offline.
- **Staff sign-in:** Admin and Ops staff at `/admin/sign-in`; Support staff at `/support/sign-in`. TOTP 2FA is mandatory and enrolled at first sign-in; it can never be turned off for staff. Sessions end after 30 minutes idle.
- **Inviting staff:** `/admin/users` → invite staff (AUSR-09/11/12/13), choose roles (`/admin/settings/roles` for custom roles; custom roles can never grant impersonation). Only a Super Admin manages staff (`admin.staff.manage`). The last Super Admin cannot be removed.
- **Minimum team for launch:** 1–2 Super Admins, **2 Finance** (two people are needed for the > $50,000 second approval if settlements are ever used), 1 Verification, 1 Moderator, 1 Operations, 1 Disputes, 1 Support. One person may hold several roles, except that a second Finance approver must be a different person.
- **Staff use a dedicated staff address**, never one that also belongs to a buyer or supplier company (FF_STAFF_NO_COMPANY).
- **Impersonation ("view as"):** Super Admin and Support only; read-only; every start and every refused write is audited; ends after 30 minutes. Use it to see what a user sees, never to act for them.
- **Leaver:** deactivate the staff user at `/admin/users` the same day (all sessions end).

## 2. Invitations (who can join)
Self-registration is invite-only (D-33): `SIGNUP_MODE=allowlist`, `SIGNUP_ALLOWLIST` in Vercel Production.

| Step | Who | How | Automated? |
|---|---|---|---|
| Choose invitees | founder | selected suppliers and buyers; exact e-mails, or `@company-domain` for a company you trust (never gmail.com or similar) | human |
| Add to the allowlist | founder | Vercel → Settings → Environment Variables → `SIGNUP_ALLOWLIST` (Production) → append, comma-separated → **Redeploy** the current production deployment | human |
| Send the link | founder or Support | e-mail the invitee from your own mailbox: buyers `https://app.tenzen.shop/auth/sign-up`; suppliers `https://app.tenzen.shop/auth/sign-up?type=supplier` | human |
| Sign-up and e-mail OTP | invitee | the app sends a 6-digit code from `no-reply@notify.tenzen.shop` | automated |
| Teammates | company owner | buyer `/buyer/settings/team`, supplier `/supplier/settings/team` (TEAM-02/07, BTEAM-02/06); invitees accept by e-mail link (TEAM-06/08/09). Teammate invitations do **not** need the allowlist | human + automated e-mail |

- An address that is not on the list gets "Tenzen is open by invitation during launch. Ask your Tenzen contact for an invitation." Nothing is created.
- **No real sign-ups until the Terms and Privacy texts are approved** (founder decision 3): sign-up asks users to agree to them.

## 3. Supplier verification
| Step | Screen | API | Role | Automated? |
|---|---|---|---|---|
| Supplier completes onboarding and uploads documents | `/onboarding/supplier`, `/supplier/verification` | SONB-01…04, VER-02, VER-05 submit | supplier owner (manager) | human |
| Queue | `/admin/verification` | — | verification, super_admin | — |
| Assign, review each document, request info, approve, reject, escalate | `/admin/verification/[caseId]`, `…/review` | VCASE-04, -05, -06, -07, -08, -09 | verification, super_admin | human decision |
| Resubmission | `/supplier/verification/resubmit` | VER-05 | supplier | human |
| Document expiry and downgrade | — | CRON-01 (daily 03:15 UTC), FF_AUTO_DOWNGRADE | system | automated |

Rules for reviewers: compare each document with the company data (legal name, trade licence, export registration, bank certificate where asked); open supplier files in the browser viewer, not in desktop apps (no virus scanning at launch, founder decision 16); record the reason for every rejection or info request; never approve on a phone call alone. The audit trail is at `/admin/verification/audit`.

## 4. Product approval
| Step | Screen | API | Role | Automated? |
|---|---|---|---|---|
| Supplier creates or imports products | `/supplier/products/new`, CSV import | PRD-02/04/05 | supplier owner, manager, sales | human |
| Moderation queue | `/admin/moderation` | — | moderator, super_admin | D-09 flag rules auto-flag suspicious listings |
| Approve, reject, request changes, set category, feature | `/admin/moderation/[productId]` | MOD-03, -04, -05, -06, -07 | moderator | human |
| Appeals | `/supplier/products/[productId]/appeal` → moderation | MOD-09 | supplier → moderator | human |

Check prohibited items (once the policy text exists), honest claims, correct category and HS code, MOQ and unit, and that images belong to the supplier. Unverified suppliers' products stay out of search.

## 5. Buyer onboarding
Allowlisted buyer signs up (`/auth/sign-up`), verifies the e-mail OTP, completes `/onboarding/buyer` (ONB-01), and lands on `/buyer`. Support watches for stuck sign-ups (no OTP received: check the Resend dashboard and §13). There is no staff-side "create buyer" action; invite through the allowlist or a company owner's team invitation.

## 6. Inquiries
Buyer asks from a product page (inquiry modal) → `/buyer/inquiries/[id]`; supplier replies at `/supplier/inquiries/[id]` (INQ-01/05/07/08/09, SINQ-04/06/07/08; SINQ-08 converts an inquiry to an order). Status automation and notifications are automated. Staff monitor at `/admin/inquiries` and can hold scam messages (FF_TRADE_HOLD). Watch for off-platform payment requests to unknown accounts in messages: hold and escalate to Disputes/Super Admin.

## 7. RFQs and quotations
- **RFQ:** buyer `/buyer/rfqs/new` → publish (RFQ-01/03), compare at `/buyer/rfqs/[id]/compare`; verified suppliers only see and quote at `/supplier/rfqs` (SRFQ-05). CRON-03 expires RFQs hourly. Staff monitor `/admin/rfqs`.
- **Quotation:** supplier `/supplier/quotations/new` (SQT-02/05/06/07); buyer `/buyer/quotations` → request revision, reject or accept (BQT-03…06). Accepting creates the order. CRON-02 expires quotations hourly. Staff monitor `/admin/quotations`.
- **BDT:** quotations and orders in BDT need a USD-BDT rate. Finance sets it at `/admin/settings/currency` before launch and keeps it current (the ±50% sanity band, FF_FX_RATE_SANITY_BAND, refuses obvious typos).

## 8. Orders and the manual payment procedure (Model A)
### 8.1 Order confirmation
Buyer places an order (direct order `/buyer/orders/new`, or by accepting a quotation) → `/buyer/orders/[id]/confirmation`. Supplier accepts or rejects at `/supplier/orders/[id]` (SORD-03 accept, -04 reject, -05 request changes, -06 start processing, -09 ready). **An order not accepted within 5 days is cancelled automatically** (CRON-04, hourly). On acceptance the app creates one `awaiting` payment record for the order total.

### 8.2 How money moves (outside Tenzen)
- The buyer pays the **supplier's own bank account** by bank transfer (T/T, 30/70 T/T, L/C at sight or D/P, as agreed on the order). The app shows: "Tenzen does not take payment. You pay the supplier directly as agreed; Tenzen tracks the payment status."
- **Tenzen never receives, holds, forwards, refunds or guarantees money.** Staff never give a Tenzen bank account to anyone.
- The buyer may upload proof at the order (Upload Payment Receipt, INV-10; FF_PAYMENT_RECEIPTS). Nobody is notified automatically yet: Finance checks the receipts daily (§15).

### 8.3 Recording a receipt (Finance)
Screen: `/admin/finance?tab=operations` (payments and the clearance queue). API: PAY-03 record received; PAY-10 for instalments. Role: `finance` (or super_admin).

1. **Evidence first.** Record a payment as received **only with evidence** of one of these kinds:
   - the buyer's **MT103 / SWIFT copy** (or the local bank-transfer advice) showing the amount, currency, date, beneficiary = the supplier, and a reference; **and**, before the order is cleared, or
   - the **supplier's bank advice** (credit advice or statement line) or the supplier's written confirmation from the company owner's verified address that the funds arrived.
   A buyer's screenshot alone, a phone call or a chat message is **not** evidence. **Never mark a payment received without evidence.**
2. **Check:** the beneficiary account's last 4 digits match the supplier's account on Tenzen; the amount and currency match the order (or the instalment); the payer is the buyer company.
3. **Bank-change rule (founder decision 13, proposed):** if the supplier's payout account was changed less than 72 hours before the payment (bank-change alert e-mail, FF_BANK_CHANGE_ALERTS; audit `supplier_bank_account.*`), call the supplier Owner on the verified phone number before recording or confirming anything.
4. **Record:** PAY-03 with the amount received (full amount; with FF_PAYMENT_INSTALMENTS part payments are separate instalment rows via PAY-10), the value date (not in the future) and the **reference field = evidence type + bank reference + file name**, e.g. `MT103 UTR1234567 / receipt INV-… / supplier advice 18 Dec`. Attach or point to the buyer's uploaded receipt.
5. Wrong entry: do not "fix" by recording again; hold the payment (§8.4) and ask a Super Admin; every action is audited.

### 8.4 Hold and release
PAY-06 hold (with a reason) when evidence is doubtful, a dispute is threatened, or a fraud signal appears; PAY-07 release returns the payment to its previous status. While a dispute is open, the payment is held automatically and release is refused until the dispute ends.

### 8.5 Clearance
- After delivery is confirmed (§10) a received payment becomes **Pending Clearance** and is eligible 3 days later. Clearance is a **human** Finance action: PAY-05 in the clearance queue (`?view=eligible`). Automatic clearance (FF_AUTO_CLEAR, CRON-06) is off for good.
- With FF_PAYMENT_INSTALMENTS on (D-32), a payment without a recorded receipt does not move to Pending Clearance. Until the flag-independent check is built (audit F-03), **never clear a payment that shows `receiptRecorded: false`** or no reference.
- Clearing moves the order to Payment Cleared → Completed (FF_COMPLETE_ON_SETTLEMENT is off under Model A).

### 8.6 Settlements: not used under Model A
`/admin/finance/settlements` (STL-*) records payouts **from Tenzen to suppliers**. Under Model A there are none: **do not create, approve or mark paid any settlement.** (If Model B is ever approved: STL-04 needs a second Finance approver above $50,000 net USD, STL-05 needs the payout bank reference, and both refuse while an included order has an open dispute.)

### 8.7 Refunds (recorded, not paid by Tenzen)
- A refund is decided in a dispute (§11) or agreed on a cancelled order. **The supplier pays it back to the buyer** (or the L/C bank acts); Tenzen only records it.
- Record with PAY-08 (from a Resolved or Closed dispute with a full or partial refund decision; capped at the decision and the received amount) or PAY-11 close on a cancelled or rejected order (a refund reference is required when money had been received). Reference = the supplier's remittance reference (MT103 of the refund) or the LC bank's advice.
- **B-107 behaviour:** PAY-08 is refused while the payment belongs to a settlement that is Scheduled, Processing or **Failed**; under Model A no settlements exist, so this only appears if a settlement was created by mistake: stop and ask a Super Admin.
- Never promise a buyer that Tenzen will refund them.

### 8.8 Failed or missing payments
Buyer says "paid" but no evidence: ask for the MT103/SWIFT copy and keep the payment `awaiting`. Supplier says "not received" after the buyer's proof: ask the supplier for a bank statement line; if still unresolved after 5 business days, hold and open a dispute or ticket. Bounced/returned transfer: record nothing (or, if already recorded, hold and ask a Super Admin to correct with an audit note).

## 9. Shipments
Supplier creates the shipment and adds events, delays and documents at `/supplier/shipments/[id]` (SSHP-02, -05, -06, -07; manual tracking entry plus a carrier link). Buyer follows at `/buyer/shipments/[id]` and can remind (BSHP-02). Operations watches `/admin/shipments`, nudges (ASHP-03), handles exceptions (ASHP-06) and can mark delivered with evidence (ASHP-05). Partial shipments are allowed (FF_MULTI_SHIPMENT).

## 10. Delivery confirmation
Buyer confirms at `/buyer/orders/[id]` (ORD-08), noting the condition (damaged or short deliveries alert Operations). **A delivered order is confirmed automatically after 7 days** (CRON-05, hourly). Confirmation starts the 3-day clearance clock (§8.5).

## 11. Disputes
Buyer `/buyer/orders/[id]/dispute`, supplier `/supplier/orders/[id]/dispute` (DSP-01/02). Disputes staff at `/admin/disputes` (`?view=board`), `/admin/disputes/[id]`: assign (ADSP-03), investigate (-04), request info (-05), resume (-06), escalate (-07), resolve with an outcome (-08), close (-09), set priority (-14). An open dispute holds clearance automatically. CRON-08 auto-closes resolved disputes (daily). The resolution records the decision (including any refund amount); the refund itself follows §8.7.

## 12. Support tickets
Users open tickets at `/buyer/support/new`, `/supplier/support/new`, or report from `/help#report` and the contact form (CONT-01, FF_CONTACT_FORM_TICKETS). Support works in `/support/tickets` (TKT-03…17: assign, reply, pending, resolve, close, escalate), searches at `/support/search`, keeps the knowledge base at `/support/kb` (FF_KB_EDITOR) and watches SLAs at `/support/sla`. CRON-07 escalates SLA breaches hourly. Category-scoped staff see only their categories. Use saved replies for common answers (invite-only message, OTP not received, how manual payment works).

## 13. Weekly platform checks
| Check | Where | Action |
|---|---|---|
| Failed e-mails | Resend dashboard (bounces, complaints); `failed` rows in `email_outbox` (ask the lead for a read-only query) | fix the address with the user; report repeated provider errors |
| Cron runs | Vercel → Observability → Cron Jobs | any non-200: report to the lead |
| Spend | Vercel → Usage; Neon console | above 75% of $50: tell the founder |
| Health monitor | GitHub Actions → `prod-monitor` | failures: §16 |
| Audit sample | `/admin/audit` | look at 10 random finance and verification actions for evidence and reasons |

## 14. What is automated (reference)
| Job | When | Effect |
|---|---|---|
| CRON-04 orders-auto-cancel | hourly :05 | cancels orders not accepted within 5 days |
| CRON-05 orders-auto-confirm | hourly :06 | confirms delivery 7 days after Delivered |
| CRON-02 / CRON-03 | hourly :07 / :08 | expires quotations / RFQs |
| CRON-07 ticket-sla | hourly :09 | SLA escalations |
| CRON-01 documents-expiry | daily 03:15 UTC | expiring verification documents, downgrades |
| CRON-08 disputes-auto-close | daily 03:16 | closes resolved disputes |
| CRON-10 rate-limits-purge | daily 03:17 | housekeeping |
| CRON-11 supplier-metrics | daily 03:18 | supplier metrics |
| CRON-09 saved-search-alerts | daily 06:00 | buyer alert e-mails |
| never | — | automatic clearance (CRON-06), automatic settlement, any bank call |

## 15. Daily launch-day review (first 14 days)
Run every morning (Dhaka time) by the operations lead; 20–30 minutes; note findings in the team channel.
1. `https://app.tenzen.shop/api/health` → `status ok, db ok`.
2. `/admin` (WF-058): GMV, active orders, clearance exceptions, unusual activity.
3. `/admin/finance` and `?tab=operations`: new buyer receipts to verify; payments `awaiting` for more than 7 days; the clearance queue (`?view=eligible`, `?view=blocked`); `/admin/finance/exceptions`.
4. Queues: `/admin/verification`, `/admin/moderation`, `/admin/disputes?view=board`, `/support/tickets`, `/support/sla`.
5. Trade: `/admin/orders` and `/admin/orders/lifecycle` (orders close to the 5-day auto-cancel), `/admin/shipments` (exceptions), `/admin/inquiries`, `/admin/rfqs`, `/admin/quotations` (held messages).
6. `/support` dashboard: SLA breached, first response time.
7. `/admin/audit`: anything unexpected (staff role changes, bank-account changes, impersonation).
8. Vercel → Observability: error rate, slow functions; Cron Jobs all 200.
9. Allowlist requests waiting for the founder.

## 16. Incident response
| Severity | Examples | First response |
|---|---|---|
| SEV1 | site down; data exposure; wrong payment record that could cause a wrong transfer; a staff account compromised | within 15 min |
| SEV2 | sign-up / OTP e-mails failing; a cron failing; uploads failing | within 1 h |
| SEV3 | a page bug with a workaround | next business day |

Steps:
1. **Detect:** `prod-monitor` e-mail, Vercel alert, user report, Super Admin job-failure alert.
2. **Triage:** `curl -s https://app.tenzen.shop/api/health`; Vercel → Deployments (latest) and Runtime Logs (search the `X-Request-Id` the user saw); Neon status; Resend status.
3. **Contain:**
   - bad release → Instant Rollback (runbook §14);
   - feature misbehaving → founder-approved flag-off row (runbook §14);
   - abuse or unwanted sign-ups → `SIGNUP_MODE=closed` and redeploy; Vercel Firewall Attack Challenge Mode for floods;
   - compromised account → deactivate it in `/admin/users` (all sessions end); for staff also review `/admin/audit` for the period;
   - payment record error → hold the payment (PAY-06), tell the affected buyer and supplier that Tenzen does not move money and they should not act on the record;
   - everything else fails → delete the `app` DNS record (cutover doc §1.8).
4. **Recover:** fix forward on `develop`, release with the runbook; data loss → Neon instant restore (runbook §4).
5. **Communicate:** affected users by e-mail; founder informed for SEV1/SEV2 immediately.
6. **Review:** within 3 days, a short note (what happened, impact, fix, follow-up) added to `docs/KNOWN_ISSUES.md` or the roadmap.

Contacts and rollback owner (fill in before launch, kept outside the repo): founder; operations lead; Finance lead; engineering lead; Vercel/Neon/Resend account owner (founder).

## History
- 18 Dec 2026: written for the soft launch (Model A, pending founder decision 1).
