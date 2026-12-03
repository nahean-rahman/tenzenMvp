# M5 Money, trust, support: scope (milestone start)

Owner: product-analyst. Written 3 Dec 2026 on `m5-money-trust-support` (from `develop` @ `5d49f0b`, M0–M4 verified and merged). Sources: `docs/spec/03 §C–F`, `04 §11–13`, `05 §10, §12, §13`, `06 §2, §11–14`, `07`, `08 §A, §B, §I–L`, `09 Orders, shipping, money; Trust & ops`, `12`, `13 Phase 5`; `docs/DECISIONS.md` (D-03, D-04, D-06, D-07, D-08, D-10, D-13, D-24, D-25, ADR-007 §8, ADR-009 item 3, ADR-010 incl. the item 4 amendment); `docs/GOALS.md` M5 and J1/J3/J4; wireframes WF-028, 053–055, 058, 071–075, 077–084, 099–109; `WIREFRAME_INVENTORY`, `FEATURE_INVENTORY`, `API_INVENTORY`, `BUSINESS_RULES`, `BLOCKERS`, `WORKFLOWS`, `ROLES_AND_PERMISSIONS`, `TASK_TRACKER` (M5 carry-over C5-1…C5-6); `packages/shared/src/status-machines.ts`, `feature-flags.ts`, `schemas/m2.ts`; `packages/db/prisma/schema.prisma`; `apps/web/src/components/shell/nav-config.ts`.

**CTO acceptance (3 Dec 2026):** decisions D1–D16 in §9 are accepted as written and binding for M5 (task plan T5-00…T5-31 in `docs/TASK_TRACKER.md`).

This is a planning input, not a review report. It carries no `BLOCKING=` line, and `merge-milestone.sh` does not read it.

## 1. Screens (29 rows: 27 in, 1 tracking-only, 1 deferred)
WIREFRAME_INVENTORY has **29** M5 rows (Counts line: M5=29), exactly the GOALS set WF-028, WF-053–055, WF-058, WF-071–075, WF-077–084, WF-099–109. Scopes after the rulings: **27 `in`** (of which WF-081, WF-083, WF-084 are D-10 screens: proposed features behind flags that default **on** in staging), **1 `tracking-only`** (WF-054, D-03), **1 `deferred`** (WF-104, D-08). No M5 WF-ID is claimed by another milestone. D-13 pairs: WF-072 = WF-106 and WF-073 = WF-107 (one implementation at `/admin/disputes`); WF-108 and WF-109 are tabs/steps of the same detail. WF-099 and WF-071 share `/admin/finance` (dashboard and operations tabs).

TRACEABILITY had empty link columns for all 29 rows; they are filled on this branch (WF-104 cites its ruling only). Status stays `todo`.

| WF-ID | Title | Route | App / roles | Features | API IDs | Notes, missing items |
|---|---|---|---|---|---|---|
| WF-028 | Invoices & Payment Receipts | `/buyer/invoices` | buyer owner, manager, viewer (`buyer.finance.view`) | F-FIN-01; F-FIN-02 (proposed) | INV-05, INV-06, ORD-05 (payment status); INV-09/10 receipts (**to add, proposed**) | Invoice status Unpaid / Paid / Partially Paid = **B-98** (FF_INVOICE_STATUS off: order payment status shown instead). Receipts panel = B-19 (FF_PAYMENT_RECEIPTS off: hidden). Buyer sidebar gets "Invoices" (03 §C has no route; inventory route kept) |
| WF-053 | Finance & Settlements | `/supplier/finance`, `/supplier/finance/settlements/:id`, `/supplier/finance/invoices` | supplier owner, manager, finance (`supplier.finance.view`); others "Finance is restricted" (BR-FIN-20) | F-FIN-03 | SFIN-01, 02, 04, INV-07, INV-08; SFIN-05 export (**to add, proposed** FF_EXTRA_EXPORTS) | Built to 05 §12 (tiles, order payment table, settlement history, invoices, explainer). Debit/credit running-balance ledger, ADJ- adjustments = B-18 (FF_BANK_RECONCILIATION off). "Request Payout", PAY- payouts removed (D-03, BR-FIN-17 rejected). Fee line hidden (B-17). Bank `•••• 4417` only (BR-FIN-14) |
| WF-054 | Payment History | `/supplier/finance/payouts` | as WF-053 | F-FIN-04 | SFIN-02, SFIN-03 | **tracking-only (D-03):** settlement and payment history; no request form, no "Available balance" |
| WF-055 | Notifications & Settings | `/supplier/notifications`, `/supplier/settings/{notifications,profile,security}` | all six supplier roles (own account) | F-NOT-01, F-SUP-09 (new) | NTF-01…04, NPREF-01/02, ME-03, AUTH (password, 2FA, sessions as on `/buyer/settings/security`) | 05 §13 type filter (Verification · Products · Inquiries · RFQs · Orders · Shipments · Payments). SMS column disabled "later" (BR-NOT-16). "Order auto-cancel warning" row only with FF_NOTIFY_EXTRA (B-36). Buyer `/buyer/notifications` (03 §C, WF-114 page) ships with it (D10) |
| WF-058 | Admin Dashboard | `/admin` | staff except support (`admin.dashboard.view`, B-46) | F-ADM-22 | ADASH-01 | 06 §2 KPI rows, charts, clearance overview, recent activity, system alerts from live queries (BR-ADM-02); metric definitions **B-100**. Amounts masked without `admin.finance.amounts.view`. "Past the 3-business-day target" alert: no rule → not shown. "Flagged items" = D-09 flag hits (approved data). Sidebar "Returns & Refunds", "Carriers" are not V1 nav (D-06, D-02) |
| WF-071 | Settlement Operations | `/admin/finance?tab=operations` (`/admin/finance/settlements`, 03 §E) | super_admin, finance (`admin.finance.view`/`.clear`/`.settle`) | F-ADM-24, F-ADM-30; F-ADM-28 (proposed) | PAY-02…08, STL-01…07, STL-09, STL-10, PAY-09 (**to add**) | Clearance queue (Clear / Hold with reason), settlement batches, two-person approval banner (BR-FIN-04/05), mark paid / failed / retry, exports. "Post Adjustment", "Reconciliation" = B-18 (off). "Reconciled", "Held" are not settlement states (08 §I): show payment dispute hold beside the row (§9 D3) |
| WF-072 / WF-106 | Dispute list / case board | `/admin/disputes` (`?view=board`) | view super_admin, operations, finance, disputes, support (`admin.disputes.view`) | F-DSP-02 | ADSP-01 | D-13 one implementation; support reaches it from the Support sidebar (§9 D8). Priority column = B-31 (FF_DISPUTE_MEDIATION off: hidden; `priority` column exists with default). Claim masked for operations, support (BR-FIN-11). 06 §12 columns owner, age; "SLA" only with B-31 |
| WF-073 / WF-107 | Dispute detail & case actions | `/admin/disputes/:id` | view as WF-072; act super_admin, disputes (`admin.disputes.manage`) | F-DSP-03 | ADSP-02…07, ADSP-09, ADSP-10…12 | Evidence from both sides, internal notes, timeline, assign, start investigation, request info ("Request More Evidence"), escalate (**B-96**), close. "Clearance held $21,400" = payment amount, masked per BR-FIN-11 |
| WF-108 | Mediation workspace | `/admin/disputes/:id?tab=mediation` | as WF-073 | F-DSP-04; F-DSP-05 (proposed) | ADSP-10, ADSP-11, ADSP-12; ADSP-13 proposals (**to add, proposed**) | FF_DISPUTE_MEDIATION off (B-31): one 3-way thread (buyer, supplier, Tenzen) + staff internal notes (BR-DSP-07); per-party channels, shared proposals, 3-day party deadline hidden |
| WF-109 | Resolution & notifications | `/admin/disputes/:id?tab=resolution` | as WF-073; templates super_admin (`admin.settings.notifications`) | F-DSP-06 | ADSP-08, NTPL-01, NTPL-02 | Decision ∈ BR-DSP-09, notes, refund amount → `Resolved`; notices BR-NOT-12 (buyer + supplier in-app + email, Disputes staff in-app). "Supplier credit note" wording: no credit-note entity; refunds are Finance tracking records (BR-PAY-07, PAY-08) |
| WF-074 | Audit Logs | `/admin/audit` | super_admin, operations, finance, disputes; verification, moderator own area (`admin.audit.view`); export super_admin | F-ADM-31 | AUD-01, AUD-02, AUD-03 | Filters actor, action, entity type / ID, date; JSON diff; entity timeline = entity filter; impersonation start/end rows visible. "Retained 7 years" = B-34 (no purge path). Support 403 (spec 12) |
| WF-075 | System Settings & Localization | `/admin/settings/system` | super_admin (edit); section roles per spec 12 | F-ADM-32, F-ADM-33 | SET-01, SET-02, CFG-01 | English only (D-04, BR-GEN-16); USD + BDT only (EUR "Not in V1"); business-rule values read-only (5 / 7 / 3 days B-16, $50,000, 30 min, 2FA). Maintenance mode (BR-ADM-01). Other editable values = **B-101** |
| WF-077 | Agent Dashboard | `/support` | super_admin, support (`support.dashboard.view`) | F-SUPP-01 | TKT-01 | 07 KPIs (Open, Unassigned, SLA at risk, SLA breached, Resolved today, Avg first response, CSAT placeholder), my queue top 10 by SLA, by category, trend, "Escalations awaiting me" (**B-96**) |
| WF-078 | Tickets List | `/support/tickets?view=` | `support.tickets.view` (verification, moderator scoped to their category) | F-SUPP-02, F-SUPP-12 | TKT-02, TKT-13 | 07 saved views and columns; SLA indicator BR-TKT-03; bulk assign / priority / merge / close (BR-TKT-15, `support.tickets.manage`) |
| WF-079 | Ticket Detail | `/support/tickets/:id` | view/work `support.tickets.view/.work`; assign, merge, reopen, close `support.tickets.manage` | F-SUPP-03, F-SUPP-11 | TKT-04…12, TKT-15/16 escalations (**to add**), KB-07, KB-08, TKT-14, UPL-01/02/05 | Reply / internal note (BR-TKT-08), canned responses, related records, KB panel, resolution summary (BR-TKT-04). "Convert to Dispute": not built (disputes are opened by the parties, BR-DSP-03; agents escalate to Disputes, BR-TKT-07). Finance amounts masked for support (BR-TKT-11) |
| WF-080 | Queue Management | `/support/tickets?view=queue` | manage super_admin, support | F-SUPP-04; F-SUPP-05 (proposed) | TKT-02, TKT-06, TKT-13 | Off (B-30): unassigned tickets grouped by category + open load per agent + manual / bulk assign. "Auto-assign Now", routing rules, max per agent = FF_TICKET_AUTO_ROUTING |
| WF-081 | SLA Dashboard & Escalation Rules | `/support/sla` | super_admin, support (rules: super_admin) | F-SUPP-06 (proposed, D-10) | SLA-01, SLA-02, SLA-04…07 (FF_SLA_ESCALATION_RULES); SLA-03 stays 404 | Targets = BR-TKT-02 read-only; wireframe "Medium 48 hours" is BR-TKT-14 **rejected** → show 3 business days. "Edit Targets" = B-101. "Team lead" does not exist (spec 12): rules may notify the assignee, Support or Super Admin roles only (§9 D8) |
| WF-082 | Knowledge Base | `/support/kb` | all staff (`support.kb.view`) | F-SUPP-07 | KB-01, KB-02 | "New Article", "Edit" = WF-083 (FF_KB_EDITOR). Audience and "Views (30d)" columns: no field or source → not built |
| WF-083 | KB Editor & Suggested Replies | `/support/kb/:article` (edit), `/support/kb/new` | super_admin, support (`support.kb.manage`, B-27) | F-SUPP-08 (proposed, D-10) | KB-03…06, KB-08…11 | KB- display ID = BR-GEN-20 (B-33). "Preview in Help Center" = HELP-02 render of the draft for staff |
| WF-084 | Support Settings & Team | `/support/settings` | super_admin (`support.settings.manage`) | F-SUPP-09 (proposed, D-10) | SSET-01…04 | "Invite Agent" = M1 staff invite (AUSR, Super Admin). Hours = B-30 calendar (display). Auto-reply e-mails are outside 08 §L: part of the D-10 feature, sandboxed (BR-NOT-18) |
| WF-099 | Finance Dashboard | `/admin/finance` | super_admin, finance | F-ADM-23 | PAY-01, STL-09 | 06 §11 payment status dashboard (counts and amounts per status), invoiced vs cleared by month, needs-attention (second approvals, failed settlements, exceptions). Aging buckets = **B-98**; unmatched bank lines = B-18; "Refund & Dispute Ledger" link = WF-104 (D-08) hidden |
| WF-100 | Invoices List | `/admin/finance/invoices` | super_admin, finance | F-ADM-25, F-ADM-30 | INV-01, INV-04, STL-10 | Status column = B-98 (off: order payment status). Export = BR-FIN-10 |
| WF-101 | Invoice Detail | `/admin/finance/invoices/:id` | super_admin, finance | F-ADM-26; F-ADM-28, F-FIN-06 (proposed) | INV-02, INV-03, PAY-03 | Shows the uploaded PDF (no generated PDF: FF_INVOICE_PDF off, B-19). "Record Payment Receipt" = PAY-03 on the order's payment (D-24). "Reconcile" = B-18. History = audit / invoice events |
| WF-102 | Settlement Reconciliation | `/admin/finance/settlements` (+ `/:id`) | super_admin, finance | F-ADM-27; F-ADM-28 (proposed) | STL-01…07; STL-08 (**→ proposed**) | FF_BANK_RECONCILIATION off: settlement records and approvals only (06 §11). Import bank statement, matching, fee difference = B-18 |
| WF-103 | Payment Methods & Currency Rates | `/admin/settings/currency` | super_admin, finance (`admin.settings.fx_rates`) | F-ADM-29 | FX-02, FX-03 | USD/BDT only (D-07, BR-FIN-15); EUR/USD row not built. Methods list = BR-PAY-10 values read-only (BEFTN is wireframe-only, B-101); card gateway "Not in V1" (BR-PAY-11 rejected) |
| WF-105 | Dispute Intake | `/buyer/orders/:id/dispute`, `/supplier/orders/:id/dispute` | buyer owner, manager (`buyer.disputes.manage`); supplier open owner, manager (`supplier.disputes.open`), respond + sales, logistics | F-DSP-01, F-DSP-08 | DSP-01…08, UPL-01/02 (`dispute_evidence`) | Category (BR-DSP-06), description, amount claimed (optional), evidence. Same route shows the case once opened (§9 D7). "Target first response 48 h" = B-31 (hidden). "Request a Return Instead" hidden (D-06). "up to 10 MB" → images ≤ 10 MB, PDF ≤ 20 MB (D-25 J5) |
| WF-104 | Chargebacks / Refunds / Dispute Ledger | — | — | F-DEF-06 | — | **deferred**, D-08 (BR-FIN-18 rejected) |

**Spec-only routes in M5** (no WF-ID; shared patterns WF-117–128, spec 10 states): `/buyer/notifications` (03 §C), `/supplier/notifications` + `/supplier/settings/{profile,security,notifications}` (03 §D), `/supplier/support` (F-SUP-08, RTKT-01…04; nav link exists behind the M5 switch), `/support/tickets/new` (F-SUPP-10, TKT-03), `/support/search` (F-SUPP-11, TKT-14; nav link exists), `/admin/finance/exceptions` (03 §E, STL-09), `/admin/settings/{roles,notifications,marketplace,orders,security}` (F-ADM-33; staff, verification, categories are M1), entry points on M4 screens: WF-026 "Report a problem" + invoices + dispute link, WF-050 "Report issue" + "View settlement", WF-069 linked tickets / disputes.

## 2. Features (FEATURE_INVENTORY)
M5 has **42** feature rows after this branch: **33 in, 8 proposed, 1 deferred**. Added: **F-SUP-09** supplier account settings (profile, security; 03 §D, 05 §13, WF-055 security block), which had no row. Proposed: F-FIN-02 (FF_PAYMENT_RECEIPTS), F-FIN-06 (FF_INVOICE_PDF), F-ADM-28 (FF_BANK_RECONCILIATION), F-DSP-05 (FF_DISPUTE_MEDIATION), F-SUPP-05 (FF_TICKET_AUTO_ROUTING), and the D-10 screens F-SUPP-06/08/09 (flags on in staging). Deferred F-DEF-06. F-FIN-05 (clearance eligibility) stays `in`; it becomes a query predicate, not a job (§9 D2). F-ADM-03 impersonation (M1, done) is regression-tested against every M5 write (§9 D13).

## 3. API IDs (API_INVENTORY)
API_INVENTORY has **99** M5 rows: **81 in, 17 proposed, 1 tracking-only (SFIN-03)**, all `todo`. Already delivered and reused: NTF-01…04, NPREF-01/02 (event keys `payment.status`, `dispute.status`, `ticket.status`, `system.alert` exist), RTKT-01…04, HELP-01/02, IMP-01…03, UPL-01/02/05, FX-01, CFG-01, AORD-02, ORD-05/06, SORD-02, ME-03.

| Domain | IDs | Count |
|---|---|---|
| Payments / clearance | PAY-01…08 | 8 |
| Settlements | STL-01…10 | 10 |
| Invoices | INV-01…08 | 8 |
| Supplier finance | SFIN-01…04 | 4 |
| FX | FX-02, FX-03 | 2 |
| Disputes (parties / admin) | DSP-01…08, ADSP-01…12 | 20 |
| Notification templates | NTPL-01, NTPL-02 | 2 |
| Support tickets, lookup | TKT-01…14 | 14 |
| SLA / support settings | SLA-01…07, SSET-01…04 | 11 |
| Knowledge base, canned responses | KB-01…11 | 11 |
| Admin dashboard, audit, settings | ADASH-01, AUD-01…03, SET-01, SET-02 | 6 |
| Cron | CRON-06 clearance, CRON-07 ticket SLA, CRON-08 dispute auto-close | 3 |

**Missing, to add (api-architect; contract first):**
| ID | Operation | Scope | Source |
|---|---|---|---|
| PAY-09 | `GET /admin/finance/payments/{paymentId}` order-level financial detail (amount, fees, FX used, net, receipts, holds, refunds) | in | 06 §11 |
| TKT-15 | `GET /support/escalations` (escalations for the caller's role / "awaiting me") | in | BR-TKT-07, 07 dashboard; B-96 |
| TKT-16 | `POST /support/escalations/{id}/close` (target team closes the linked case, note) | in | BR-TKT-07; B-96 |
| ROLE-01 | `GET /admin/settings/roles` (system roles + permission matrix, custom roles) | in | 06 §14, BR-ADM-04 |
| ROLE-02…04 | `POST` / `PATCH` / `DELETE /admin/settings/roles/{roleId}` (custom roles only) | in | BR-ADM-04, §9 D12 |
| ORD-15 | `GET /buyer/orders/facets` (supplier filter options) | in | C5-3 (perf N15) |
| INV-09, INV-10 | buyer payment receipts list / upload | proposed, FF_PAYMENT_RECEIPTS | B-19 |
| SFIN-05 | supplier finance CSV export | proposed, FF_EXTRA_EXPORTS | WF-053, `supplier.finance.manage` |
| DSP-09, DSP-10 | buyer / supplier appeal (`Resolved → Investigating` within 7 d) | proposed, FF_DISPUTE_APPEAL | B-31 |
| ADSP-13 | dispute proposals (share / record agreed) | proposed, FF_DISPUTE_MEDIATION | B-31 |

**Inventory fixes (ROLES_AND_PERMISSIONS and spec 12 win; §9 D14):**
| API | Inventory today | Should be |
|---|---|---|
| PAY-01, 02, 04; STL-01, 03, 09; INV-01…03 | + `staff:disputes` | super_admin, finance only (`admin.finance.view`; 06 §11 "Finance + Super Admin"). Disputes read amounts through ADSP-02 |
| ADASH-01 | + `staff:support` | without support (`admin.dashboard.view`, B-46) |
| KB-01, 02, 07, 08 | super_admin, support | all seven staff roles (`support.kb.view`; every staff role works tickets, 12 "Support tickets E") |
| DSP-02 open (supplier) | + sales, logistics | owner, manager (`supplier.disputes.open`, BR-DSP-03); sales and logistics respond (DSP-06/08) |
| DSP-03 buyer view | + viewer | owner, manager (`buyer.disputes.manage`; 12 Buyer Viewer "—"); viewers see the Disputed badge on the order |
| TKT-03 create on behalf, TKT-06 assign, TKT-12 reopen | all staff | super_admin, support (`support.tickets.manage`; `ticketMachine` actors) |
| TKT-05 PATCH | one role set | priority change = `support.tickets.manage`; category, related object = `support.tickets.work` |
| CRON-06 | in | proposed, FF_AUTO_CLEAR (B-14): eligibility is a predicate (§9 D2) |
| STL-08 reconcile | in | proposed, FF_BANK_RECONCILIATION (B-18) |
| SLA-03 | proposed | stays 404 even with FF_SLA_ESCALATION_RULES on: BR-TKT-02 values are approved and fixed (B-101) |

**Contract notes:** every state change returns 409 `invalid_state_transition` outside WORKFLOWS (BR-GEN-01) and writes its audit row in the same transaction (BR-GEN-06); C5-2: add `order.payment_cleared`, `order.completed`, `shipment.ready` to `x-audit-event` and drop `NOT_YET_IN_CONTRACT`; PAY-05 refuses unless `pending_clearance`, `clearance_eligible_at ≤ now`, no open dispute, not held (BR-PAY-05); PAY-06 reason required; STL-04 409 `second_approver_required` when the same user approves twice above the threshold; STL-05 payout reference required (BR-FIN-03); STL-06 reason required; DSP-01/02 409 outside the BR-DSP-04 window; ADSP-05 names the party; ADSP-08 decision ∈ BR-DSP-09, refund amount required for full / partial refund, ≤ order total; TKT-07 resolve needs type + summary (BR-TKT-04); NTF-01 `type` filter (05 §13); finance amounts `null` + `masked: true` (ADR-010 item 9) in PAY/STL/INV/ADSP/ADASH/TKT-04/TKT-14/AUD-02 for callers without the amounts key.

## 4. Business rules for M5
**Approved (enforce), 76:**
- General (12): BR-GEN-01, 02 (INV-, STL-, DSP-, TKT-), 03, 04, 05, 06, 07, 08 (audit append-only; no update/delete path), 09, 12, 14, 15
- Payment (8): BR-PAY-01, 02, 03, 04 (open dispute holds clearance), 05, 06, 07, 10 (WF-103 list)
- Finance (13): BR-FIN-01, 02, 03, 04 (> $50,000 second approval), 06, 08, 10, 11, 13, 14, 15, 16, 20
- Dispute (13): BR-DSP-01, 02, 03, 04, 06, 07, 08, 09, 10, 11, 12, 13, 15
- Ticket (13): BR-TKT-01…12, 15 (BR-TKT-01/02/05/06 partly done in M2 on the requester side)
- Notifications (7): BR-NOT-09 (payment cleared / settlement paid), 12 (dispute), 13 (ticket), 14 (failed settlement → Super Admin), 16, 17, 18
- Impersonation / admin (10): BR-IMP-01…04, 06; BR-ADM-01, 02, 04 (custom roles), 13; BR-GEN-16 (English only)

**Proposed rules M5 depends on, existing (flag off unless stated):**
| BR-ID | Rule | Flag | Blocker |
|---|---|---|---|
| BR-PAY-08 | One payment record per order at Accepted (implemented without flag, M4 D1); instalments | FF_PAYMENT_INSTALMENTS | B-13 |
| BR-PAY-09 | Automatic clearance after N days | FF_AUTO_CLEAR | B-14 |
| BR-ORD-20 | Completed when the settlement is Paid (off: right after Payment Cleared) | FF_COMPLETE_ON_SETTLEMENT | B-12 |
| BR-FIN-05 | Two-person basis (net USD, > $50,000, distinct users, creator may approve first, Super Admin counts) | — (security control, strictest reading) | B-15 |
| BR-FIN-07 | Platform fee 0 % | FF_PLATFORM_FEE | B-17 |
| BR-FIN-09 | Invoices from supplier PI/CI; generated PDFs; buyer receipts | FF_INVOICE_PDF, FF_PAYMENT_RECEIPTS | B-19 |
| BR-FIN-12 | Masking covers finance records only | — (implemented) | B-28 |
| BR-FIN-19 | Adjustments, bank-statement import, matching | FF_BANK_RECONCILIATION | B-18 |
| BR-FIN-22 | Bank-detail change alerts | FF_BANK_CHANGE_ALERTS (**register in M5**) | B-58 |
| BR-DSP-05 | Window Accepted → Payment Cleared; one open dispute per order | FF_DISPUTE_WINDOW_EXTENDED | B-11 |
| BR-DSP-14 | Priority + 48 h; party reply → Investigating; appeal; mediation channels | FF_DISPUTE_MEDIATION, FF_DISPUTE_APPEAL, **FF_DISPUTE_PARTY_RESUME (new)** | B-31 |
| BR-TKT-13 | Business-day calendar, default Medium, Pending → Assigned on reply, own tickets only | — (implemented as proposed) | B-30 |
| BR-TKT-16 | Automatic routing | FF_TICKET_AUTO_ROUTING | B-30 |
| BR-TKT-17, 18 | Self-service channel `web`; customer reopen | — / FF_TICKET_CUSTOMER_REOPEN | B-64 |
| BR-NOT-19 | Extra events (auto-cancel warning); in-app always on | FF_NOTIFY_EXTRA | B-36 |
| BR-GEN-20 | KB-, AUD-, ADJ- display prefixes | — | B-33 |
| BR-GEN-21 | Notification read state not audited | — (approved rule applies until decided) | B-47 |
| BR-ADM-05 | Audit rows never purged | — (append-only) | B-34 |
| BR-IMP-05 | No staff targets; 30 min | — (security control) | B-37 |
| BR-ORD-31 | 5 / 7 / 3-day values editable | FF_EDITABLE_ORDER_RULES | B-16 |

**New proposed rules (added to BUSINESS_RULES.md on this branch, each with a BLOCKERS row and an off flag):**
| BR-ID | Rule | Flag | Blocker |
|---|---|---|---|
| **BR-DSP-16** | Dispute escalation assigns a Super Admin picked by the escalator and notifies every Super Admin in-app | **FF_ESCALATION_ROUTING** | **B-96** |
| **BR-TKT-19** | A ticket escalation (linked case) notifies the target role in-app and lands in that team's queue until closed with a note | **FF_ESCALATION_ROUTING** | **B-96** |
| **BR-PAY-12** | Refund and cancellation outcomes: partial refund → remainder clearable; full refund → order Completed without clearance; payment rows of orders cancelled after acceptance closed by Finance | **FF_REFUND_OUTCOMES** | **B-97** |
| **BR-FIN-23** | Invoice status (Unpaid / Partially Paid / Paid / Overdue), due date and aging buckets | **FF_INVOICE_STATUS** | **B-98** |
| **BR-FIN-24** | Settlement guards: refused without a bank account on file; payments of orders with an open dispute excluded | **FF_SETTLEMENT_GUARDS** | **B-99** |
| **BR-ADM-17** | Dashboard metric definitions (GMV, active orders, finance overview amounts, unusual activity, SLA performance) | — (display definitions implemented as proposed, like B-28) | **B-100** |
| **BR-ADM-18** | Further editable platform settings (admin IP allowlist, supported countries, payment-methods list, SLA targets) | **FF_EDITABLE_PLATFORM_SETTINGS** | **B-101** |

**Rejected (do not build):** BR-FIN-17 (payout requests, WF-053/054), BR-FIN-18 (chargebacks ledger, WF-104), BR-FIN-21 (bank details to buyer), BR-PAY-11 (gateway, WF-103), BR-TKT-14 (Medium 48 h, WF-081).

**New flags** for `PROPOSED_FLAGS` (default off): FF_ESCALATION_ROUTING, FF_REFUND_OUTCOMES, FF_INVOICE_STATUS, FF_SETTLEMENT_GUARDS, FF_EDITABLE_PLATFORM_SETTINGS, FF_DISPUTE_PARTY_RESUME, FF_BANK_CHANGE_ALERTS (planned in M1, never registered).

**Whole-workflow blockers: none.** Every GOALS path runs on approved rules with proposed flags off: payment `Pending Clearance` → eligible at +3 d with no open dispute (BR-PAY-03/04) → Finance Clear (BR-PAY-05/06) → order `Payment Cleared` → `Completed` (B-12 off) → settlement batch → approve (second distinct approver above $50,000) → Paid with reference → payments `Settled`, notices (BR-FIN-02…06, BR-NOT-09); dispute open → investigate → request info → resolve with decision → hold released → auto-close after 7 d (BR-DSP-01…11); ticket assign → pending → resolve with summary → auto-close after 5 d, escalation recorded as a linked case (BR-TKT-07 with B-96 off). The three weak spots are display-only or off-path: invoice status (B-98), refund edge cases (B-97), metric definitions (B-100).

## 5. Status machines (`status-machines.ts` vs CLAUDE.md, 08 §I–K, WORKFLOWS)
Dispute, ticket and settlement states match CLAUDE.md / 08 exactly; payment matches 08 §I.
| # | Finding | Action |
|---|---|---|
| M1 | `disputeMachine` `resume` lists `buyer.disputes.manage` / `supplier.disputes.respond` without a flag; party reply → Investigating is B-31 proposed | gate the party actors behind FF_DISPUTE_PARTY_RESUME (staff resume stays) |
| M2 | `disputeMachine` `appeal` (Resolved → Investigating, parties) has no flag; appeal is B-31 proposed | add `flag: FF_DISPUTE_APPEAL` |
| M3 | `resolved → closed` allows `admin.disputes.manage` besides `system`; 06 §12 only says "after 7 days with no appeal" | keep (staff close is a WORKFLOWS row); CRON-08 is the 7-day path |
| M4 | Escalate is not a status change (WORKFLOWS "unchanged, escalated") | non-status guarded update + audit `dispute.escalated` (B-96 for routing) |
| M5 | `paymentMachine` hold from `received` / `pending_clearance` and release to either: the service must return to the stored prior status, as ADR-010 O5 does for orders | add `payments.on_hold_from_status`, `hold_source` (`finance` / `dispute`), `hold_reason` (§6) |
| M6 | `partially_refunded` has no exit and `refunded` is terminal; nothing moves the order after a refund | B-97 (FF_REFUND_OUTCOMES off: as is) |
| M7 | `settlementMachine` `approve` is one row; two-person rule needs a first approval that does not move the state | first approval = guarded non-status update (`first_approved_by_id`), second (distinct user) moves to `processing`; ≤ threshold one approval moves |
| M8 | `ticketMachine` `resume` (Pending → Assigned) has `system` (customer reply, B-30) without a flag | keep: BR-TKT-13 is implemented as proposed (B-30 workaround "defaults applied"); record in the ticket ADR |
| M9 | Ticket merge: WORKFLOWS "Closed (merged)" via `close` with resolution type `Duplicate` (BR-TKT-04) and `merged_into_id` | backend |
| M10 | Register `payment`, `settlement`, `dispute`, `ticket` audit names in `TRANSITION_AUDIT_EVENTS` (+ C5-2 order names) | backend, api-architect |
| M11 | `FORCE_STATUS_REFUSED_TARGETS` keeps `payment_cleared` and `completed` (C5-4) | §9 D4 |

## 6. Entities and migrations
**Already in the schema:** `payments` (received / refunded amounts, `clearance_eligible_at`, cleared by), `settlements` (STL-, period, gross / fees / net, `net_usd_minor`, `bank_last4`, `requires_second_approval`, first / second approver), `settlement_items`, `invoices` (INV-, type, number, amount, currency, file), `disputes` (DSP-, opened by + kind, category, amount claimed, priority, owner, decision, notes, refund, `first_response_due`), `evidence`, `messages` (`thread_type = dispute`, `is_internal`), `tickets` (TKT-, SLA dues, pause, resolution), `ticket_messages`, `kb_articles` (KB-), `notifications`, `notification_preferences`, `audit_logs`, `system_settings`, `fx_rates`, `impersonation_sessions`, `supplier_bank_accounts`, `order_events`.

**Missing (database-engineer, one M5 migration):**
| # | Gap | Source |
|---|---|---|
| S1 | `payments`: `on_hold_from_status`, `hold_source`, `hold_reason`, `held_by_id`, `held_at`, `received_reference`, `refund_dispute_id`, `version` | BR-PAY-05/07, §5 M5 |
| S2 | `settlements`: `failed_at`, `retry_count`, `version`; unique "a payment in at most one non-failed settlement" | BR-FIN-02/03 |
| S3 | `disputes`: `assigned_at`, `investigation_started_at`, `info_requested_from` (buyer / supplier), `escalated_at`, `escalated_by_id`, `escalation_reason`, `escalated_to_id` (B-96 on), `decided_by_id`, `version`; `dispute_events` timeline (as `order_events`, §9 D9) | 06 §12, BR-DSP-08/12 |
| S4 | `tickets`: `merged_into_id`, `linked_ticket_id` (BR-TKT-06), `sla_at_risk_at`, `sla_breached_at`, `first_response_breached`, `version`; `ticket_events`; `ticket_escalations` (ticket, target team, reason, status open / closed, closed by, note) | 07, BR-TKT-06/07, B-96 |
| S5 | `TicketChannel` enum lacks `internal` (BR-TKT-12) | BR-TKT-12 |
| S6 | `canned_responses` (title, body, category, author, status) | 07 "canned responses" |
| S7 | `notification_templates` (event key, channel, subject, body, updated by) seeded from `notify/registry.ts` | 06 §14 |
| S8 | `custom_roles` + `custom_role_permissions` (existing keys only) and assignment to staff | BR-ADM-04, §9 D12 |
| S9 | Flag-only tables: `sla_policies` (read-only seed of BR-TKT-02), `escalation_rules`, `support_agent_profiles` (D-10); `payment_receipts` (B-19); `invoices.due_at` (B-98) | D-10, B-19, B-98 |
| S10 | Upload purposes `dispute_evidence`, `invoice_document`, `ticket_attachment` with view keys; UPL-05 `Ticket` read case (T2-16 open item) | ADR-009 item 3 (closes L-3 for M5) |

**Seed (spec 11, fictional, D-20):** payments in every status (incl. one `pending_clearance` 2 days after confirmation, one eligible, one held by Finance, one held by a dispute, one partially refunded); settlements Scheduled / Processing / Paid / Failed, one above $50,000 with one approval; invoices (proforma, commercial) for seeded orders; disputes in each status with evidence from both sides, one Resolved 8 days ago (auto-close), one per decision type; tickets in each status and priority incl. one at risk and one breached, one Pending, one Resolved 6 days ago, one escalated; KB articles published + draft; canned responses; FX USD/BDT. Wireframe names (Hamburg Home, Casa Marino, Holland Basics, ORD-24009, STL-3310, INV-10264) are not spec 11.

## 7. Roles and permissions (ROLES_AND_PERMISSIONS, spec 12)
| Key | Holders | M5 APIs |
|---|---|---|
| `buyer.finance.view` | buyer owner, manager, viewer | INV-05, 06 (INV-09/10 `buyer.finance.manage`, owner, flagged) |
| `buyer.disputes.manage` | buyer owner, manager | DSP-01, 03, 05, 07 (DSP-09 flagged) |
| `supplier.finance.view` / `.manage` | owner, manager, finance / owner, finance | SFIN-01…04, INV-07/08 / SFIN-05 (flagged) |
| `supplier.disputes.open` / `.respond` / `.view` | owner, manager / + sales, logistics / + finance | DSP-02 / DSP-06, 08 / DSP-04 |
| `admin.finance.view`, `.clear`, `.settle`, `.export`, `.refund_record` | super_admin, finance | PAY-01…09, STL-01…10, INV-01…04 |
| `admin.finance.amounts.view` | super_admin, finance, disputes | unmasks every finance amount |
| `admin.disputes.view` / `.manage` | + operations, finance, support / super_admin, disputes | ADSP-01, 02, 10 / ADSP-03…09, 11, 12 |
| `support.tickets.view` / `.work` / `.manage` | all staff (verification, moderator category-scoped) / same / super_admin, support | TKT-02, 04, 08 / TKT-05, 07, 09, 10, 15, 16 / TKT-03, 06, 11, 12, 13 |
| `support.dashboard.view`, `support.lookup` | super_admin, support | TKT-01, TKT-14 |
| `support.kb.view` / `.manage` | all staff / super_admin, support | KB-01, 02, 07, 08 / KB-03…06, 09…11 |
| `support.settings.manage` | super_admin | SLA-03…07, SSET-02, 04 |
| `admin.dashboard.view` | staff except support | ADASH-01 |
| `admin.audit.view` / `.export` | super_admin, operations, finance, disputes; verification, moderator own area / super_admin | AUD-01, 02 / AUD-03 |
| `admin.settings.*` | roles, notifications, marketplace: super_admin; fees, fx_rates: + finance; orders: + operations | ROLE-01…04, NTPL, SET, FX-02/03 |
| `cron` | `CRON_SECRET` | CRON-07, 08 (CRON-06 flagged) |

Cross-cutting: OWN_* failures answer 404 (another company's invoice, dispute, evidence or settlement); impersonation is read-only on every M5 write (403 `impersonation_read_only`) and the staff user's own masking applies (§9 D13); staff 2FA + 30-min idle; finance amounts inside audit `before` / `after` are masked for roles without `admin.finance.amounts.view`. Permission tests: each role × every M5 endpoint, plus cross-tenant 404s (buyer A on buyer B's invoice / dispute / evidence, supplier on another supplier's settlement), supplier sales open dispute → 403, buyer viewer dispute → 403, disputes on `/admin/finance` → 403, support on `/admin` → 403, moderator ticket outside Product listing → 404, same Finance user approving twice above $50,000 → 409.

## 8. Notifications
In-app + e-mail per BR-NOT-17, sandboxed (BR-NOT-18), deep links per BR-GEN-15.
| Trigger | Recipients | Event key | Rule |
|---|---|---|---|
| Payment cleared | buyer + supplier members; Finance staff | `payment.status` | BR-NOT-09 |
| Settlement paid | supplier members (buyers of the included orders); Finance | `payment.status` | BR-NOT-09, BR-FIN-06 |
| Settlement failed | Super Admin | `system.alert` | BR-NOT-14 |
| Dispute opened / updated / resolved | buyer + supplier members with dispute keys; Disputes staff | `dispute.status` | BR-NOT-12 ("updated" = status change, info request, non-internal message or evidence; §9 D7) |
| Ticket reply / status | requester; assignee (Support) | `ticket.status` | BR-NOT-13 |
| Escalation (dispute, ticket) | Super Admins / target role | `system.alert` | B-96 (off) |
| Bank detail changed | supplier Owner + Finance | `system.alert` | B-58 (off) |
| SLA warning / breach rules | per WF-081 rule | `system.alert` | D-10 (FF_SLA_ESCALATION_RULES) |

## 9. Carry-overs, gaps and decisions
### Carry-overs into M5
| # | Item | What M5 must do |
|---|---|---|
| C5-1 | Payment rows of orders cancelled after acceptance stay `awaiting` | Listed in Finance Exceptions; outcome B-97 (§9 D3) |
| C5-2 | Audit names `order.payment_cleared`, `order.completed`, `shipment.ready` not in the contract | api-architect adds them with PAY-05; drop `NOT_YET_IN_CONTRACT` |
| C5-3 | Perf N15 second ORD-05 call for supplier options | ORD-15 facets + `order-list.tsx` |
| C5-4 | AORD-04 force to `payment_cleared` / `completed` | §9 D4 |
| C5-5 | Remove `FF_RELEASE_M3_QUOTING` / `FF_RELEASE_M4_ORDERS` | first M5 task (§9 D1) |
| C5-6 | Perf S7, image backfill, B-83 cron schedule | M6, not M5 (cron jobs CRON-07/08 join `staging-cron.yml` and are proven locally) |
| C5-7 | B-58 and B-64(b) say "settle before M5" | §9 D16, D8 |
| C5-8 | T2-16: UPL-05 has no `Ticket` read case; ADR-009 L-3 open for M5 purposes | §6 S10 |

### Wireframe vs ruling / spec (ruling wins)
| WF | Wireframe shows | Ruling / source | Build |
|---|---|---|---|
| WF-053, 054 | Request Payout, PAY- payouts, available balance | D-03, BR-FIN-17 rejected | History only |
| WF-053, 071, 102 | Ledger balance, ADJ- adjustments, bank import, matching | B-18 | FF_BANK_RECONCILIATION off |
| WF-028, 100, 101 | Invoice Unpaid / Paid / Overdue, "Issued via Tenzen.shop" PDF, receipts | B-98, B-19 | Flags off |
| WF-099 | Aging buckets, unmatched bank lines, refund ledger link | B-98, B-18, D-08 | Hidden |
| WF-103 | EUR/USD, BEFTN, card gateway | D-07, BR-PAY-10, BR-PAY-11 | USD/BDT rate; BR-PAY-10 list |
| WF-081 | Medium 48 h, "Edit Targets", "team lead" | BR-TKT-14 rejected, BR-TKT-02, 12 | 3 business days, read-only, existing roles |
| WF-079 | "Convert to Dispute" | BR-DSP-03 | Escalate to Disputes |
| WF-105 | 48 h target, "Request a Return Instead", 10 MB | B-31, D-06, D-25 J5 | Hidden, hidden, J5 limits |
| WF-108 | Per-party channels, proposals, 3-day deadline | B-31 | 3-way thread |
| WF-058 | "past 3-business-day target", Returns & Refunds / Carriers nav | no rule; D-06, D-02 | Not shown |
| WF-106…109 | Support-console sidebar "Cases / Mediation" | D-13 | `/admin/disputes` link from Support nav |
| WF-074 | "Retained 7 years" | B-34 | Append-only, no copy promise |
| all | Companies / IDs not in spec 11, © 2025, "Buyer/Supplier Portal" | D-20, D-23, 13 gaps | Spec 11 seed, shells as built |

### New blockers logged (BLOCKERS.md, `open`, founder)
B-96 escalation targets for disputes and tickets (BR-DSP-16, BR-TKT-19, FF_ESCALATION_ROUTING) · B-97 refund and post-acceptance cancellation outcomes on payment tracking (BR-PAY-12, FF_REFUND_OUTCOMES) · B-98 invoice status, due date, aging (BR-FIN-23, FF_INVOICE_STATUS) · B-99 settlement guards (BR-FIN-24, FF_SETTLEMENT_GUARDS) · B-100 dashboard metric definitions (BR-ADM-17, implemented as proposed) · B-101 further editable platform settings (BR-ADM-18, FF_EDITABLE_PLATFORM_SETTINGS). B-31 gains FF_DISPUTE_PARTY_RESUME.

### Decisions needed (CTO), each with the recommended default
- **D1 Release switches.** First task removes the M3/M4 switches (C5-5). The M5 PR adds `FF_RELEASE_M5_MONEY_SUPPORT` to `SHIPPED_RELEASES` and re-runs M0–M4 e2e with it on; specs asserting hidden M5 links are rewritten (not deleted). Entry points: supplier Finance, admin Disputes / Finance / Audit / Settings, support Tickets / Customer lookup / KB, notification-centre links, WF-026 Report a problem + invoices, WF-050 Report issue + View settlement, WF-069 linked tickets / disputes, buyer Invoices. Switch removed in the first M6 task.
- **D2 Clearance eligibility is a predicate, not a state.** Eligible = payment `pending_clearance`, `clearance_eligible_at ≤ now`, order without an open dispute, payment not on hold (08 §B, BR-PAY-03/04/05). The clearance queue reads it; no job writes it. CRON-06 → proposed under FF_AUTO_CLEAR (B-14). Clear is allowed without a recorded receipt (D-24: Finance's tracking judgment); the UI shows "No receipt recorded".
- **D3 Holds.** Following WORKFLOWS: opening a dispute moves a `received` / `pending_clearance` payment to `on_hold` (`hold_source = dispute`, prior status stored); resolving or closing the last open dispute releases dispute holds only; Finance holds (reason) release only by Finance. Awaiting payments keep their status (the predicate still blocks). C5-1 rows and refunded payments show in Exceptions with no action while B-97 is off.
- **D4 Order after clearing.** PAY-05 moves payment → `cleared` and order → `Payment Cleared` in one transaction (lock order → payment, ADR-010), then `Completed` at once while FF_COMPLETE_ON_SETTLEMENT is off (B-12). AORD-04 keeps refusing `payment_cleared` / `completed` (C5-4): Finance clearance is the only path, so eligibility and disputes cannot be bypassed.
- **D5 Settlements.** STL-02 builds one batch for one supplier and one currency (09 has one currency per settlement) from selected `cleared` payments in no other live settlement; fees 0 (B-17); `net_usd_minor` at the current FX-03 rate; `bank_last4` snapshot. Approve: ≤ $50,000 one approval → Processing; > $50,000 first approval recorded, second by a different `admin.finance.settle` holder → Processing (B-15 strictest, no flag). Mark paid with reference → payments `settled` + BR-NOT-09; failed (reason) → Super Admin alert; retry → Processing.
- **D6 Invoices.** Finance creates invoice records (INV-04): proforma or commercial (platform_fee hidden, B-17), supplier invoice number, amount, currency, issue date, and a PDF (new upload or an existing order PI/CI document). No generated PDF, no receipts, no status (B-19, B-98 off). Buyer (WF-028) and supplier (WF-053) read their own; buyers also see the order payment status.
- **D7 Disputes.** Open per BR-DSP-03/04 (B-11 off; several open disputes per order are allowed while BR-DSP-05 is off, `has_open_dispute` = any dispute in Open / Investigating / Waiting for Information). Intake and case view share `/buyer|supplier/orders/:id/dispute`. One 3-way thread + staff internal notes; staff move Waiting → Investigating (M1, B-31). Resolve: decision, notes, refund amount (required for refunds, ≤ order total); Finance records the refund (PAY-08). Auto-close after 7 d (CRON-08). "Updated" notices = status change, info request, non-internal message or evidence.
- **D8 Tickets.** Manual assignment (B-30); SLA per BR-TKT-02 with the B-30 calendar; CRON-07 logs at-risk / breached events and auto-closes Resolved after 5 d; SLA targets read-only; WF-080 off = category groups + agent load; add `internal` channel (BR-TKT-12) and keep `web` for self-service (BR-TKT-17 as implemented; B-64(b) stays open); escalation = `ticket_escalations` row visible to the target role (B-96 off); `/supplier/support` reuses RTKT; Support sidebar links to `/admin/disputes` (read).
- **D9 Timelines.** `dispute_events` and `ticket_events` written in the same transaction as the audit row (pattern of M4 D8); `audit_logs` stays the staff trail.
- **D10 Notification centre.** `/buyer/notifications`, `/supplier/notifications` (NTF-01 `type` filter), `/supplier/settings/{notifications,profile,security}` reusing the buyer account APIs; SMS disabled "later".
- **D11 Dashboards and audit.** ADASH-01 live queries per 06 §2 with B-100 definitions; Support denied; amounts masked. Audit search per 06 §13 with own-area scope and masked finance values; export Super Admin, itself audited.
- **D12 Settings.** Sections per 03 §E. Writable only where approved: custom roles (BR-ADM-04: system roles stay read-only because spec 12 defines them; custom roles use existing keys except `admin.users.impersonate`, which CLAUDE.md limits to Super Admin and Support), notification templates, FX rates, maintenance mode; staff and flag rules are M1. Fixed values read-only. Everything else B-101.
- **D13 Impersonation.** IMP-01…03 unchanged. Every M5 write is tested for 403 `impersonation_read_only`. While impersonating, finance amounts follow the **staff user's** own `admin.finance.amounts.view` (BR-FIN-11, BR-TKT-11 approved), so Support stays masked when viewing as a supplier Finance user.
- **D14 API fixes.** Apply §3 additions and inventory fixes before implementation; detail every M5 outline to `x-detail: full`.
- **D15 Upload purposes.** `dispute_evidence` (parties of the dispute + `admin.disputes.view`), `invoice_document` (`buyer.finance.view` / `supplier.finance.view` of the order + `admin.finance.view`), `ticket_attachment` (requester + `support.tickets.view` in scope); all private, audited on read.
- **D16 Bank-change alerts (B-58).** Register FF_BANK_CHANGE_ALERTS (off) and build BR-FIN-22 behind it in M5, since settlements now pay to the stored account; the settlement keeps its `bank_last4` snapshot.

## 10. Journeys (GOALS: J1, J3, J4 must pass by M5)
| Journey | M5 steps (earlier steps re-run) | WF-IDs |
|---|---|---|
| J1 | 14 Finance clears after the +3-day clock → `Payment Cleared`, all parties notified; 15 `Completed`, both sides see clearance | WF-071, WF-099, WF-026, WF-053 |
| J3 | 11 second half (Finance clears), 12 settlement create → approve → Paid with reference → payments `Settled`, supplier notified, 13 supplier follows clearance and settlement | WF-071, WF-102, WF-053, WF-054 |
| J4 | 2 dashboard from live data; 7 dispute investigate → request info → resolve, hold released, parties notified; 8 support picks a ticket, replies, escalates to Ops, resolves with summary; 9 audit trail shows every step | WF-058, WF-072/073, WF-108, WF-109, WF-076…079, WF-074 |

Tags: `@J1`, `@J3`, `@J4` are used now (full journeys, controllable clock for +3 d, +7 d dispute close, +5 d ticket close). Add a > $50,000 settlement with two Finance users and a dispute-held clearance as separate WF-tagged specs.

## 11. Out of scope for M5
| Item | Why |
|---|---|
| WF-104 chargebacks / refunds ledger | D-08 |
| Payout requests | D-03 |
| Payment capture, gateway, escrow | D-01, D-07, BR-PAY-02 |
| Returns / refund requests | D-06 (refunds are dispute outcomes) |
| GA4 / Meta / product feeds | D-11 |
| Perf S7, image backfill, staging cron schedule | M6 (C5-6) |
| Every flag-off feature in §4 | founder blockers |

## 12. Milestone-end check (before the M5 gate)
- All 27 in-scope WF-IDs `Done` with `@WF-xxx` tests and evidence; WF-054 tracking-only shipped as history; WF-104 out of the gates.
- `@J1`, `@J3`, `@J4` pass, with `@J2` and the M4 journey still green.
- Every M5 API row `done` with tests, including §3 additions; proposed rows answer 404 with their flag off; inventory fixes applied.
- Every payment, settlement, dispute and ticket state change is server-enforced (409 outside WORKFLOWS) and writes an audit row in the same transaction.
- Two-person rule, eligibility predicate, dispute hold and release, CRON-07 and CRON-08 covered with the controllable clock.
- `FF_RELEASE_M5_MONEY_SUPPORT` on in code; M0–M4 pass with it on; `nav-no-404.spec.ts` covers every M5 link.
- Permission and impersonation tests per §7 and D13; masking verified per staff role.
- Nothing listed here silently dropped; any descoping needs a DECISIONS entry.

## 13. Plan coverage check (T5-01, 3 Dec 2026)
Checked against the task plan T5-00…T5-31 (`docs/TASK_TRACKER.md`). Inventories synced on this branch: WORKFLOWS (Order clear / complete, Payment, Settlement, Dispute, Support ticket tables per D2–D9), ROLES_AND_PERMISSIONS "M5 endpoint keys" (§3 fixes + §7), BUSINESS_RULES (D-sources on 19 existing rules, new flags listed; no rule added, no status changed), FEATURE_INVENTORY (F-FIN-05 predicate wording, feature → task map), WEB_ROUTE_INVENTORY "M5 planned pages", WIREFRAME_SPEC_MAP M5 rulings, TRACEABILITY (F-FIN-05, F-DSP-07 links).

**Screens (27 in + WF-054 tracking-only), all mapped:** WF-028, 053, 054, 071, 099…103 → T5-09 · T5-15 · T5-20; WF-072/106, 073/107, 105, 108, 109 → T5-10 · T5-16 · T5-21; WF-077…084 → T5-11 · T5-17 · T5-22; WF-055, 058, 074, 075 → T5-12 · T5-18 · T5-23; journeys → T5-26. WF-104 deferred, no task.

**Features (42), all mapped:** see FEATURE_INVENTORY "M5 plan coverage".

**Business rules (§4), all mapped:**
| Rules | Tasks |
|---|---|
| BR-GEN-01, 06, 07 (409 + audit in the transaction) | T5-02, T5-03 (contract), T5-07 (machines, audit names), T5-08 (audit), T5-09…T5-12 |
| BR-GEN-02 (INV-, STL-, DSP-, TKT-), 03, 04, 05, 12 (version) | T5-04, T5-05, builders |
| BR-GEN-08, BR-ADM-05 (append-only audit) | T5-12 |
| BR-GEN-09 (server authorization) | T5-07, builders, T5-24 |
| BR-GEN-14, 15 (confirm dialogs, deep links) | T5-14, T5-15…T5-18, T5-08 (notification links), T5-19 |
| BR-GEN-16, BR-ADM-01, 02, 04, 13, BR-ADM-17, 18, BR-ORD-31 | T5-12, T5-18 |
| BR-PAY-01…07, 10, 12; BR-PAY-08, 09; BR-ORD-20 | T5-08, T5-09, T5-15, T5-20 |
| BR-FIN-01…16, 19, 20, 22…24; BR-FIN-05 two-person | T5-09, T5-15, T5-20 (two-person spec), T5-24 |
| BR-DSP-01…16 | T5-07 (M1, M2 flags), T5-08 (holds), T5-10, T5-16, T5-21 |
| BR-TKT-01…13, 15…19 | T5-04 (`internal` channel), T5-11, T5-17, T5-22 |
| BR-NOT-09, 12, 13, 14, 16, 17, 18, 19; BR-GEN-21 | T5-08 (registry), T5-09…T5-12, T5-18 |
| BR-IMP-01…06, BR-FIN-11, BR-TKT-11 (masking under impersonation) | T5-08 (masking), T5-12, T5-23, T5-24 |
| BR-GEN-20 (KB- display IDs) | T5-04, T5-11 |

**Gaps for the CTO (no rule added; each has a recommended default):**
| # | Gap | Recommended default |
|---|---|---|
| G1 | TKT-15 lists escalations for the target role (Ops, Finance, Verification, Disputes), but no frontend task gives those roles a place to see them: WF-077 "Escalations awaiting me" is Super Admin and Support only (`support.dashboard.view`) | Add a saved view "Escalated to my team" on `/support/tickets` (all staff hold `support.tickets.view`) to T5-17, with TKT-16 close there; QA in T5-22 |
| G2 | PAY-09 order-level financial detail (06 §11: amount, fees, FX used, net) has an API task (T5-09) but no named screen in T5-15 | A detail drawer from the WF-071 clearance queue and the WF-101 invoice detail, in T5-15 |
| G3 | Scope §7 assigns no key to SLA-01/02 and SSET-01/03 (API_INVENTORY: Super Admin, Support) | T5-03 contract uses `support.dashboard.view` for SLA-01/02 and SSET-01/03 (Super Admin, Support), `support.settings.manage` for writes |
| G4 | BR-NOT-19 "Order auto-cancel warning" preference row (WF-055, FF_NOTIFY_EXTRA off) is not named in T5-12 / T5-18 | T5-18 hides the row while the flag is off; T5-23 asserts it |
| G5 | `docs/WEB_ROUTE_INVENTORY.md` "M4 planned pages" still lists the built M4 routes as planned | tech-writer moves them to **Pages** in T5-29 (docs only) |

