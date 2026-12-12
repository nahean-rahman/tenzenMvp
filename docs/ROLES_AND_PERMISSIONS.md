# Roles and permissions matrix

Owner: product-analyst / security. Source: spec 12 (all three matrices and the Rules section), spec 06/07 action lists, CLAUDE.md, D-13, D-24, D-25 J4. Written 29 Nov 2026 on `m0-foundations`.

The backend encodes this file in `packages/shared`. Permission keys are stable identifiers, so do not rename them without updating this file. Every endpoint checks:
1. the **permission key**,
2. the **ownership rule**,
3. state preconditions from `docs/WORKFLOWS.md` and `docs/BUSINESS_RULES.md`.

The UI hides or disables controls with a reason, but that is never the enforcement (BR-GEN-09, BR-GEN-10). Every write is audit-logged (BR-GEN-07).

## Enforcement status (M1, 30 Nov 2026, branch `m1-supply`)
- The "API IDs" and "Tests" columns are filled for the 28 keys the M1 endpoints check. The API IDs come from `x-permission` in `docs/api/openapi.yaml`. Keys still marked `todo` have no endpoint yet (M2–M5).
- Server tests for these keys live in `tests/api/*.api.test.ts`. The browser role matrix is `e2e/security/m1-permission-matrix.spec.ts`: every staff role against each M1 admin page and list API, write APIs without the key (403 `missing_permission`), customers on the admin console, staff without 2FA, supplier role limits, and another supplier's records (404). Run results are in `docs/TEST_RESULTS.md`.
- **Flagging rules (WF-090, FLAG-01..05)** need `admin.settings.verification`, so only Super Admin and Verification can open the editor. Moderator, Support and Finance get the in-console Permission Denied page and 403 from the API (`e2e/admin/flag-rules.spec.ts`, `e2e/security/m1-permission-matrix.spec.ts`).
- **Resolving a flag hit (FLAG-06)** needs console access plus the key of the hit's target: `admin.moderation.decide` for product hits, `admin.verification.review` for supplier hits.
- **Categories and HS codes (WF-065, WF-066)** need `admin.categories.manage` (Super Admin, Moderator).
- **Staff targets.** Suspending, reactivating or changing the roles of staff (AUSR-03, AUSR-04, AUSR-06) also needs `admin.staff.manage` (Super Admin). The last active Super Admin cannot be suspended, deactivated or demoted (BR-ADM-14, proposed, enforced as the strictest reading; see B-53 and B-55).
- **Impersonation (IMP-01..03)** is built in M1: only `admin.users.impersonate` holders (Super Admin, Support) can start it, and it is read-only and audit-logged.
- **Invitations (TEAM-06, TEAM-08, TEAM-09)** take no permission key. The invitation token authorizes them, and TEAM-06 also needs a session whose email matches the invitation.

## M2 endpoint keys (CTO decisions D1, D4, D9; 30 Nov 2026)
Source: `docs/reviews/M2/scope.md` §1 "Role and scope mismatches" and "CTO decisions". The spec 12 keys below win over the `authenticated` / `buyer:owner,manager` scopes first written in API_INVENTORY; api-architect aligns `x-permission` and API_INVENTORY in T2-03. Tests stay `todo` until the M2 API and permission-matrix tests run.

| # | Endpoints | Key | Allowed | Denied | Source |
|---|---|---|---|---|---|
| 1 | SAVE-01…07, RECV-01/02 (saved items, saved searches, recently viewed) | `account.saved.manage` | buyer owner, manager, viewer (SELF) | guest 401; supplier-only and staff users 403 | 03 §C (`/buyer/saved`, `/buyer/recent`), 04 §13, CTO D9 |
| 2 | BUY-02, BUY-04/05/06 (company profile, address writes) | `buyer.company.manage` | buyer owner (OWN_BUYER) | buyer manager and viewer 403 (they read via BUY-01/03 with `buyer.company.view`) | 12 Buyer "Company profile & team" (F / V / V), BR-ACC-14, CTO D9 |
| 3 | RTKT-01…04 (requester tickets) | `support.tickets.own` | buyer and supplier roles (SELF: requester) | guest 401; staff accounts 403 (staff work tickets in the Support Console, M5) | 07 Create ticket, CTO D9 |
| 4 | CONT-01 (contact form) | none (public) | — while `FF_CONTACT_FORM_TICKETS` is off: the endpoint returns 404 for everyone | scope `proposed`; with the flag on it creates a Ticket (B-35 default) | B-35, BR-ADM-06 (proposed), CTO D4 |
| 5 | SAVE-02/03/05/06/07, RECV-02 (writes) | as row 1 | — | — | audited: each write writes an AuditLog row (BR-GEN-07 approved; exemption BR-GEN-23 proposed, B-65), CTO D9 |

Other M2 mappings: INQ-01 (moved to M2, CTO D1) uses `buyer.inquiries.write` (buyer owner, manager; OWN_BUYER; supplier must pass the public-visibility predicate, BR-DISC-05). BUY-01, BUY-03, BTEAM-01 use `buyer.company.view`. BTEAM-02…06 (BTEAM-06 resend, CTO D5) use `buyer.team.manage`. ME-03 uses `account.profile.manage`; NPREF-01/02 use `account.notifications.manage`. Release switches (`FF_RELEASE_M3_QUOTING`, `FF_RELEASE_M4_ORDERS`, CTO D2) are not permissions: the target endpoints check their own keys.

**M3 endpoint keys (scope 30 Nov 2026, `docs/reviews/M3/scope.md` §6; spec 12 keys win over API_INVENTORY).** Inquiries: INQ-02/03/04/06 `buyer.inquiries.view`, INQ-05/07…10 `buyer.inquiries.write`; SINQ-01/02/03/05 `supplier.inquiries.view`, SINQ-04 (reply and internal note)/06/07 `supplier.inquiries.write`. RFQs: RFQ-04…07 `buyer.rfqs.view`, RFQ-01/02/03/08/09/10 `buyer.rfqs.write`; SRFQ-01/02 `supplier.rfqs.view` (RFQ_VISIBLE), **SRFQ-03/04/05 `supplier.rfqs.write` (owner, manager, sales; narrowed by CTO D6, 1 Dec 2026; API_INVENTORY and openapi fixed in T3-02, 34fc087)**. Quotations: BQT-01/02 `buyer.quotations.view`, BQT-03/04/05 `buyer.quotations.respond`, BQT-06 `buyer.quotations.accept`; SQT-01/03 `supplier.quotations.view`, SQT-02/04…12 `supplier.quotations.write` (RFQ quotes also RFQ_QUOTABLE). Trade monitoring: ATRD-01…06 `admin.trade.view`, ATRD-07 and new ATRD-12 (clear flag) `admin.trade.flag`, ATRD-08/09/11 and **ATRD-10 `admin.trade.manage` (super_admin, operations; moderator removed by CTO D6, 1 Dec 2026; the API_INVENTORY row still lists moderator until T3-03)**. Read receipts INQ-06 / SINQ-05 and SRFQ-03…05 are audited until B-76 is decided (BR-GEN-24 proposed; CTO D6 clarification, 1 Dec 2026). Hold release / close (ATRD-13/14, proposed, FF_TRADE_HOLD) and Escalate (ATRD-08, proposed, FF_TRADE_ESCALATION) use `admin.trade.manage`; with their flags off the endpoints answer 404.

## M4 endpoint keys (CTO decisions D2, D7, D9, D10; ADR-010 sign-off; 2 Dec 2026)
Source: `docs/reviews/M4/scope.md` §3 "Inventory fixes", §7 and "CTO decisions (2 Dec 2026)"; ADR-010 with its CTO sign-off (`docs/DECISIONS.md`); the T4-02 / T4-03 contract in `docs/api/openapi.yaml` (0ff6e25, a55bb92). The spec 12 keys win over the scopes first written in API_INVENTORY. No key is added and no role gains or loses a key: the fixes below choose which existing key an endpoint checks. Tests stay `todo` until the M4 permission matrix (T4-40) runs.

| # | Endpoints | Key | Allowed | Denied | Source |
|---|---|---|---|---|---|
| 1 | BSHP-02 remind supplier (Missing Tracking shipment) | `buyer.orders.place` | buyer owner, manager (OWN_BUYER via the shipment's order) | buyer viewer 403 (a write); `buyer.shipments.view` alone is not enough | BR-SHP-05, scope §7, contract T4-02 |
| 2 | SORD-05 request changes, SORD-06 start processing | `supplier.orders.update` | supplier owner, manager, **sales** | logistics, finance, viewer 403 | spec 12 Orders (Sales E), scope §3, D10 |
| 3 | SORD-09 mark ready | `supplier.orders.update` **or** `supplier.shipments.write` | supplier owner, manager, **sales**, logistics | finance, viewer 403 | WORKFLOWS Order, `orderMachine`, scope §3, D10 |
| 4 | SORD-12 post order message | `supplier.orders.update` | supplier owner, manager, sales | **logistics 403** (spec 12 Orders: Logistics V), finance, viewer 403 | scope §3, D10 |
| 5 | SORD-08 order documents | by kind: `supplier.orders.update` (PI, CI, inspection, other) or `supplier.shipments.write` (packing list, B/L, AWB, CoO) | owner, manager (all kinds); sales (order kinds); logistics (shipping kinds) | the other kinds 403 | scope §3, D10 |
| 6 | SINQ-08 convert inquiry to order | `supplier.inquiries.write` | supplier owner, manager, **sales** | logistics, viewer 403; finance 403 (no inquiry key) | BR-INQ-07, M4 CTO D7, scope §3 |
| 7 | SINQ-13 assignable members of the caller's company (`id`, `name`, `isCaller`; active users only) | `supplier.inquiries.view` | supplier owner, manager, sales, logistics, viewer (own company only) | finance 403; no other company's members are ever listed | BR-INQ-10, T4-F3 (carry-over C3), contract T4-03 a55bb92 |
| 8 | ORD-08 confirm delivery | `buyer.orders.confirm_delivery` | buyer owner, manager, on an order **In Transit or Delivered and not yet confirmed** | viewer 403; any other status or a confirmed order 409 | BR-ORD-14, M4 CTO D2, D12 |
| 9 | Shipment events SSHP-05 (and SSHP-02/04/06/07) | `supplier.shipments.write` | supplier owner, manager, logistics, events up to Delivered | sales 403 (sales may mark ready but not ship), finance, viewer 403 | M4 CTO D2; the state service also checks the actor on the machine row (ADR-010 item 2) |
| 10 | ASHP-05 mark delivered (reason + 1–5 evidence files required) | `admin.shipments.manage` | Super Admin, Operations; may step the order Ready for Shipment → Shipped → In Transit → Delivered | finance, disputes, support (view only) 403 | BR-ORD-15, BR-SHP-08, M4 CTO D2, ADR-010 sign-off point 1 |
| 11 | Delivery evidence files (`delivery_evidence`, UPL-05) | `admin.shipments.view` (entity path only; no company view key) | staff with `admin.shipments.view` and the uploader | buyer and supplier members 404 (evidence is staff-only) | ADR-010 item 9, sign-off point 3; ADR-009 item 3 amendment (T4-07) |
| 12 | ORD-11 / SORD-11 documents | `buyer.orders.view` / `supplier.orders.view` | readers of the order | — | non-deleted documents of the order and its shipments (B-85 off-behaviour, scope §3) |

Actors on order and shipment moves (M4 CTO D2): the supplier (`supplier.shipments.write`: owner, manager, logistics) records shipment events up to Delivered; Operations (`admin.shipments.manage`) record events and mark delivered with evidence; the buyer (`buyer.orders.confirm_delivery`) confirms from In Transit or Delivered, which moves an In Transit shipment to Delivered with the actor `system`; CRON-04 / CRON-05 act as `system`. No carrier actor exists in V1 (D-02). The order and shipment state service rejects an actor that is not listed on the matched machine row with 403 `forbidden` (ADR-010 item 2), behind the route's own key check.

## M5 endpoint keys (scope 3 Dec 2026; CTO decisions D12–D15 accepted 3 Dec 2026)
Source: `docs/reviews/M5/scope.md` §3 "Inventory fixes" and §7, CTO decision D14 ("ROLES_AND_PERMISSIONS and spec 12 win"). Every key below already exists in the permission table; no key is added. API_INVENTORY rows that disagree are corrected by the api-architect (T5-02 / T5-03, contract first).

**Inventory fixes (API_INVENTORY today → binding value):**

| # | Endpoints | Key | Allowed | Denied | Source |
|---|---|---|---|---|---|
| 1 | PAY-01, 02, 04; STL-01, 03, 09; INV-01…03 (finance console reads) | `admin.finance.view` | Super Admin, Finance | Disputes 403 (reads amounts through ADSP-02), all other staff 403 | 06 §11, 12 Staff: Finance |
| 2 | ADASH-01 | `admin.dashboard.view` | every staff role except Support | Support 403 | 12 Dashboard "V (support)", B-46 |
| 3 | KB-01, 02, 07, 08 | `support.kb.view` | all seven staff roles | customers 403 | 07, 12 Support tickets E |
| 4 | DSP-02 open a dispute (supplier) | `supplier.disputes.open` | supplier owner, manager | sales, logistics 403 (they respond: DSP-06/08), finance, viewer 403 | BR-DSP-03, 12 Disputes |
| 5 | DSP-03 buyer dispute view | `buyer.disputes.manage` | buyer owner, manager | viewer 403 (sees the Disputed badge on the order) | 12 Buyer: Confirm delivery / open disputes |
| 6 | TKT-03 create on behalf, TKT-06 assign, TKT-11 merge, TKT-12 reopen, TKT-13 bulk; TKT-05 priority change | `support.tickets.manage` | Super Admin, Support | other staff 403 | 07, `ticketMachine` actors |
| 7 | TKT-05 category / related object change | `support.tickets.work` | all staff in scope (verification, moderator category-scoped) | out-of-scope ticket 404 | 07, scope §3 |
| 8 | CRON-06 clearance job | `cron` | — | 404 while FF_AUTO_CLEAR is off (eligibility is a predicate, CTO D2) | B-14 |
| 9 | STL-08 reconcile | `admin.finance.settle` | Super Admin, Finance | 404 while FF_BANK_RECONCILIATION is off | B-18 |
| 10 | SLA-03 edit targets | `support.settings.manage` | — | 404 even with FF_SLA_ESCALATION_RULES on (BR-TKT-02 values fixed) | B-101 |
| 11 | Every M5 write during a view-as session | — | — | 403 `impersonation_read_only`; finance amounts follow the staff user's own `admin.finance.amounts.view` | BR-IMP-02, BR-FIN-11, BR-TKT-11, CTO D13 |

**Keys per M5 endpoint (scope §7):**

| Key | Holders | M5 endpoints |
|---|---|---|
| `buyer.finance.view` / `buyer.finance.manage` | buyer owner, manager, viewer / owner | INV-05, 06 / INV-09, 10 *(proposed, FF_PAYMENT_RECEIPTS, B-19)* |
| `buyer.disputes.manage` | buyer owner, manager | DSP-01, 03, 05, 07; DSP-09 *(proposed, FF_DISPUTE_APPEAL, B-31)* |
| `supplier.finance.view` / `supplier.finance.manage` | owner, manager, finance / owner, finance | SFIN-01…04, INV-07, 08 / SFIN-05 *(proposed, FF_EXTRA_EXPORTS)* |
| `supplier.disputes.open` / `.respond` / `.view` | owner, manager / + sales, logistics / + finance | DSP-02 / DSP-06, 08 (DSP-10 proposed) / DSP-04 |
| `admin.finance.view`, `.clear`, `.settle`, `.export`, `.refund_record` | Super Admin, Finance | PAY-01…09, STL-01…10, INV-01…04, FX-02/03 (with `admin.settings.fx_rates`) |
| `admin.finance.amounts.view` | Super Admin, Finance, Disputes | unmasks every finance amount (PAY / STL / INV / ADSP / ADASH / TKT-04 / TKT-14 / AUD-02) |
| `admin.disputes.view` / `.manage` | Super Admin, Disputes, Operations, Finance, Support / Super Admin, Disputes | ADSP-01, 02, 10 / ADSP-03…09, 11, 12 (ADSP-13 proposed, FF_DISPUTE_MEDIATION) |
| `support.tickets.view` / `.work` / `.manage` | all staff (verification, moderator category-scoped) / same / Super Admin, Support | TKT-02, 04, 08 / TKT-05 (category, related object), 07, 09, 10, 15, 16 / TKT-03, 05 (priority), 06, 11, 12, 13 |
| `support.dashboard.view`, `support.lookup` | Super Admin, Support | TKT-01, TKT-14 |
| `support.kb.view` / `.manage` | all staff / Super Admin, Support | KB-01, 02, 07, 08 / KB-03…06, 09…11 (FF_KB_EDITOR, D-10) |
| `support.settings.manage` | Super Admin | SLA-04…07 (FF_SLA_ESCALATION_RULES, D-10), SSET-02, 04 |
| `admin.dashboard.view` | staff except Support | ADASH-01 |
| `admin.audit.view` / `.export` | Super Admin, Operations, Finance, Disputes; Verification, Moderator own area / Super Admin | AUD-01, 02 / AUD-03 (the export is itself audited) |
| `admin.settings.roles`, `.notifications`, `.marketplace`, `.security`, `.system` / `.fees`, `.fx_rates` / `.orders` | Super Admin / + Finance / + Operations | ROLE-01…04 (custom roles only; refused keys below, CTO D12 + T5-28), NTPL-01/02, SET-01/02, FX-02/03 |
| `cron` (`CRON_SECRET`) | scheduler | CRON-07, CRON-08 (CRON-06 flagged) |

**Custom roles (ROLE-01…04, BR-ADM-04, ADR-011 item 11).** A custom role may grant only staff-workspace keys (`ownership: staff`) that are not in `CUSTOM_ROLE_REFUSED_KEYS` (`packages/shared/src/permissions.ts`). The refused keys are:
- `admin.users.impersonate`, `console.admin.access` and `console.support.access` (CTO D12). Impersonation stays with Super Admin and Support. A custom role adds rights but never opens a console.
- `admin.staff.manage`, `admin.settings.roles`, `admin.settings.security` and `admin.users.reset_access`. These grant or reset access, so a custom role holding them could escalate to Super Admin or impersonation (T5-28, M5 security S3, `0c814fc`).

ROLE-02 / ROLE-03 answer 422 `permission_not_assignable` for a refused key. The DB CHECK `custom_role_permissions_refused_keys_ck` backs this, and at sign-in a session keeps only `CUSTOM_ROLE_ASSIGNABLE_KEYS`. Custom-role keys never apply during impersonation. Tested in `tests/api/admin-platform.api.test.ts` ("ROLE-02 refuses admin.users.impersonate, console and non-staff keys, unknown keys and non-staff assignees (422)") and `e2e/admin/wf-075-settings.spec.ts`.

**Impersonation read set (`IMPERSONATION_READ_KEYS`, CTO D13, T5-13 / T5-28).** During a view-as session the overlay uses the target's `*.view` keys plus `public.catalog.view` and four keys that are the only read key of their area:
- `account.profile.manage`: ME-01 (the viewed user's /me).
- `buyer.disputes.manage`: DSP-03 / DSP-04 and buyer `dispute_evidence` reads. Buyer viewers hold no dispute key, so Support viewing as a buyer Owner or Manager reads their disputes through it.
- `account.notifications.manage`: NTF-01, NTF-02 and NPREF-01 reads, and the notification settings page. NTF-03 / NTF-04 and NPREF-02 stay refused.
- `support.tickets.own`: RTKT-01 / RTKT-03 reads of the target's own tickets. RTKT-02 / RTKT-04 stay refused.

Because these keys also guard writes, writes are refused in two more layers. `route()` refuses every mutating method with 403 `impersonation_read_only`, audited as `impersonation.write_refused`. Every state service calls `assertWriteAllowed`; since T5-28 (security S4, `d165d4d`) this includes `markRead`, `markAllRead`, notification preferences and own-ticket create / reply. Contact Support forms are read-only during view-as (`51a45a7`). Tested in `e2e/security/m5-impersonation.spec.ts` and `e2e/security/m5-permission-matrix.spec.ts` (every served M5 write → 403, audited, nothing changes).

Named denials tested in T5-24: supplier sales opening a dispute → 403; buyer viewer on a dispute → 403; Disputes on `/admin/finance` → 403; Support on `/admin` → 403; moderator on a ticket outside Product listing → 404; the same Finance user approving twice above $50,000 → 409 `second_approver_required`; another company's invoice, dispute, evidence or settlement → 404 (OWN_*).

## Role codes
| Code | Role | Kind | Notes |
|---|---|---|---|
| `guest` | Not signed in | public | `public.catalog.view` only |
| `staff.super_admin` | Super Admin | staff | Full control (spec 12 "F" everywhere) |
| `staff.verification` | Verification Officer | staff | |
| `staff.moderator` | Moderator | staff | |
| `staff.operations` | Operations | staff | |
| `staff.finance` | Finance | staff | |
| `staff.disputes` | Dispute Manager | staff | |
| `staff.support` | Support Agent | staff | |
| `supplier.owner` … `supplier.viewer` | Owner, Manager, Sales, Logistics, Finance, Viewer | supplier membership | One role per membership (09 Membership) |
| `buyer.owner` … `buyer.viewer` | Owner, Manager, Viewer | buyer membership | |
| `system` | Scheduled jobs | internal | Writes audit rows with `actor_role = system`; never granted to a user |

A user's effective keys are the union of:
- the keys of their staff role, if they are staff,
- the keys of each active membership, applied only to resources of that membership's company.

Invited-but-not-accepted and removed memberships grant nothing.

## Ownership rules
| Rule | Definition |
|---|---|
| none | Public data; still filtered by visibility rules (BR-PRD-02, BR-VER-15, BR-SUP-01/02) |
| SELF | `resource.user_id` (or `requester_user_id`, `notification.user_id`) = actor user ID |
| OWN_BUYER | Actor holds an active buyer membership with `company_id = resource.buyer_company_id`. Child resources resolve through their parent: shipment, payment, invoice, dispute, document and message use the order, inquiry or RFQ they belong to. |
| OWN_SUPPLIER | Actor holds an active supplier membership with `company_id = resource.supplier_id`, with the same child resolution |
| RFQ_VISIBLE | The supplier may see an RFQ when its status is `Published`, `Quotes Received` or `Shortlisted`, or when the supplier already quoted on it (any status), **and** one of these holds: visibility is `all_verified` (any active supplier company, read-only if Unverified; and, B-81 approved D-31, a `pending` company that finished registration (`onboarding_completed_at` set), read-only with the quote lock `supplier_not_verified`, never in the `rfq.matching` notice audience); visibility is `exporters_only` and supplier level ≥ `verified_exporter`; or visibility is `invited` and `supplier_id ∈ invited_supplier_ids` |
| RFQ_QUOTABLE | All of these hold: RFQ_VISIBLE; RFQ status ∈ {Published, Quotes Received, Shortlisted}; deadline > now; supplier status `active`; supplier level ≥ `verified` (≥ `verified_exporter` for `exporters_only`) (BR-VER-13) |
| STAFF_GLOBAL | Staff role with 2FA verified in this session and no more than 30 min idle (BR-AUTH-01/02). There is no company ownership: staff act platform-wide unless an area scope is given. |
| `*` (scoped) | The role holds the key only within the area given in the Ownership rule column, for example Verification only for tickets in category Verification |

## Cross-cutting enforcement
- **Impersonation.** During a view-as session the effective keys are the target user's read-only keys: every `*.view` key in their roles plus `IMPERSONATION_READ_KEYS` (see "M5 endpoint keys"). Every write returns 403 `impersonation_read_only`, the banner is always shown, and start and end are audit-logged. Only `admin.users.impersonate` holders may start a session (BR-IMP-01…05).
- **Suspended supplier company.** Members lose every write key on products, inquiries, RFQs and quotations, and public visibility ends (BR-SUP-01…06, B-25).
- **Suspended or deactivated user.** No session can be created (BR-AUTH-13).
- **Two-person rule.** Approving a settlement over $50,000 needs two `admin.finance.settle` approvals from different users (BR-FIN-04/05).
- **Self-action limits.** Staff cannot suspend, reset or change the role of their own account. The last Owner of a company and the last Super Admin cannot be removed (BR-ACC-04).
- **Reasons.** Actions that spec 06/08 marks "reason required" reject an empty reason with 422. These include reject, suspend, hold, cancel, force status, extend, escalate and withdraw.

## Masked (M) semantics
Spec 12 gives Verification, Moderator, Operations and Support "M" (masked) for "Finance: amounts", and spec 07 says agents see finance amounts masked. Masking is done on the server:
- Masked fields are **never sent** to the client. They come back as `null` with `"masked": true`, and the UI renders `••••` with the tooltip "Amount hidden for your role".
- **Masked for every staff role without `admin.finance.amounts.view`:**
  - payment amounts and instalments,
  - clearance amounts,
  - settlement gross, fees and net,
  - invoice amounts,
  - platform fee, adjustments and refund amounts,
  - dispute "amount claimed", "refund amount" and "clearance held" values,
  - FX-converted totals in finance views,
  - the finance figures on the dashboard (GMV, pending/cleared amounts).
- **Never masked** for anyone who may view the order or quotation: order and quotation commercial values (unit price, line totals, order subtotal and total). This is the proposed scope (B-28), and WF-068/069 show order totals to Operations.
- Bank details show the last 4 digits at most. This applies to everyone, including Finance and Super Admin, because the platform moves no funds (BR-FIN-14, D-24, D-25 J4).
- Supplier and buyer roles have no M. They either see their own company's finance data (`supplier.finance.view`, `buyer.finance.view`) or get the "restricted" state (BR-FIN-20).

## F / E interpretation (proposed, B-26)
Spec 12 uses F (full), E (edit) and V (view) without defining F against E. This file maps them as follows:

| Spec 12 cell | Mapping |
|---|---|
| Supplier "Company profile & verification": Owner F, Manager E | Manager: `supplier.company.edit` and `supplier.verification.documents.write`. Owner adds `supplier.company.legal.manage` and `supplier.verification.submit`. |
| Supplier "Products": Owner/Manager F, Sales E | Sales: `supplier.products.write`. Owner and Manager add `supplier.products.manage` (archive, delete drafts, bulk, import). |
| Supplier "Orders (accept/reject)": Owner/Manager F, Sales E | Sales: `supplier.orders.update`. Owner and Manager add `supplier.orders.decide`. |
| Supplier "Disputes (respond)": Owner/Manager F, Sales/Logistics E | Sales and Logistics: `supplier.disputes.respond`. Owner and Manager add `supplier.disputes.open`. |
| Staff "Support tickets": Super Admin/Support F, others E | E: `support.tickets.view` and `support.tickets.work`. F adds `support.tickets.manage`. |
| Staff "Inquiry / RFQ / quote monitoring": Moderator E (flag), Operations F | Moderator: `admin.trade.flag`. Operations adds `admin.trade.manage`. |
| Staff "Orders: manual intervention": Disputes E (hold) | Disputes: `admin.orders.hold` only. |
| Staff "Disputes": Finance V (refund exec) | Finance: `admin.disputes.view` and `admin.finance.refund_record`. |

Capabilities that spec 12 does not list (B-27) are granted as follows:
- buyer Viewer gets `buyer.orders.view` and `buyer.shipments.view`,
- Moderator gets `admin.suppliers.view`,
- `support.kb.manage` goes to Support and Super Admin,
- the flagging rules editor sits in `admin.settings.verification`,
- `admin.users.export` goes to Super Admin.

## Permission keys
| Permission key | Action / resource | Roles granted | Ownership rule | Source | API IDs | Tests |
|---|---|---|---|---|---|---|
| `public.catalog.view` | Browse homepage, categories, search, product and supplier pages, collections | guest + all | none; only `Approved` products of `active` suppliers (BR-SUP-01) | 03 §A, 04 §1–5 | CAT-02, VPOL-01 | tests/api/verification-criteria-category.api.test.ts, tests/api/admin-categories.api.test.ts |
| `account.profile.manage` | Edit own name, phone, avatar, locale, currency, time zone | any signed-in user | SELF: user_id = actor | 04 §13, 05 §13 | — | todo |
| `account.security.manage` | Change password, enrol/reset own 2FA, view/revoke own sessions | any signed-in user | SELF | 04 §13, 05 §13 | — | todo |
| `account.notifications.manage` | Read/mark own notifications; edit own event × channel preferences | any signed-in user | SELF: notification.user_id = actor | 04 §13, 05 §13, 08 §L | — | todo |
| `account.workspace.switch` | Switch between workspaces the user holds a membership or staff role in | any signed-in user | only workspaces with a membership/staff role (D-13) | 03, D-13 | — | todo |
| `account.saved.manage` | Save/unsave products and suppliers; recently viewed; saved searches (FF_SAVED_SEARCHES) | `buyer.owner`, `buyer.manager`, `buyer.viewer` | SELF: saved_item.user_id = actor | 03 §C, 04 §13 | SAVE-01..07, RECV-01, RECV-02 (M2) | todo |
| `support.tickets.own` | Create a ticket, view and reply to own tickets, reopen (07 rules) | `buyer.owner`, `buyer.manager`, `buyer.viewer`, `supplier.owner`, `supplier.manager`, `supplier.sales`, `supplier.logistics`, `supplier.finance`, `supplier.viewer` | SELF: ticket.requester_user_id = actor | 07 Create ticket | RTKT-01..04 (M2) | todo |
| `buyer.company.view` | View buyer company profile, addresses and team | `buyer.owner`, `buyer.manager`, `buyer.viewer` | OWN_BUYER | 12 Buyer: Company profile & team | BUY-01, BUY-03, BTEAM-01 (M2) | todo |
| `buyer.company.manage` | Edit buyer company profile, addresses, contact info | `buyer.owner` | OWN_BUYER | 12 Buyer: Company profile & team (F) | BUY-02, BUY-04..06 (M2) | todo |
| `buyer.team.manage` | Invite, remove, change role of buyer team members | `buyer.owner` | OWN_BUYER; cannot remove/demote the last Owner (BR-ACC-04) | 12 Buyer: Company profile & team (F) | BTEAM-02..06 (M2) | todo |
| `buyer.inquiries.view` | List and read company inquiries and threads | `buyer.owner`, `buyer.manager`, `buyer.viewer` | OWN_BUYER: inquiry.buyer_company_id | 12 Buyer: Inquiries / RFQs | — | todo |
| `buyer.inquiries.write` | Send inquiry, message, request quotation, close, convert to RFQ, report | `buyer.owner`, `buyer.manager` | OWN_BUYER | 12 Buyer: Inquiries / RFQs (F) | INQ-01 (M2, CTO D1) | todo |
| `buyer.rfqs.view` | List and read company RFQs | `buyer.owner`, `buyer.manager`, `buyer.viewer` | OWN_BUYER: rfq.buyer_company_id | 12 Buyer: Inquiries / RFQs | — | todo |
| `buyer.rfqs.write` | Create, edit, save draft, publish, extend deadline, close, cancel RFQ; invite suppliers | `buyer.owner`, `buyer.manager` | OWN_BUYER | 12 Buyer: Inquiries / RFQs (F) | — | todo |
| `buyer.quotations.view` | View quotations addressed to the company; compare | `buyer.owner`, `buyer.manager`, `buyer.viewer` | OWN_BUYER: quotation.buyer_company_id; never `Draft` quotations | 12 Buyer: Inquiries / RFQs | — | todo |
| `buyer.quotations.respond` | Shortlist, request revision, reject a quotation | `buyer.owner`, `buyer.manager` | OWN_BUYER | 12 Buyer: Inquiries / RFQs (F) | — | todo |
| `buyer.quotations.accept` | Accept / award a quotation (creates order in Pending Supplier Acceptance) | `buyer.owner`, `buyer.manager` | OWN_BUYER | 12 Buyer: Accept quotations / place orders | — | todo |
| `buyer.orders.view` | List and read company orders, timeline, documents, messages | `buyer.owner`, `buyer.manager`, `buyer.viewer` | OWN_BUYER: order.buyer_company_id (Viewer: B-27) | 12 Buyer (implied by Viewer role), 04 §11 | ORD-05, ORD-06, ORD-09, ORD-11, ORD-12, BDASH-01 (M4) | todo |
| `buyer.orders.place` | Direct order request (D-01; Draft per supplier = cart, M4 CTO D6), submit/edit/delete Draft, cancel (Draft/PSA), reorder, message supplier, remind supplier on a Missing Tracking shipment (BSHP-02) | `buyer.owner`, `buyer.manager` | OWN_BUYER | 12 Buyer: Accept quotations / place orders, D-01 | ORD-01..04, ORD-07, ORD-10, ORD-13, BSHP-02 (M4) | todo |
| `buyer.orders.confirm_delivery` | Confirm delivery from In Transit or Delivered (not yet confirmed) with condition and optional photo (BR-ORD-14, M4 CTO D2) | `buyer.owner`, `buyer.manager` | OWN_BUYER | 12 Buyer: Confirm delivery / open disputes | ORD-08 (M4) | todo |
| `buyer.shipments.view` | Track shipments of company orders: list (`/buyer/shipments`, M4 CTO D9) and detail. Remind supplier is a write and needs `buyer.orders.place` (BSHP-02) | `buyer.owner`, `buyer.manager`, `buyer.viewer` | OWN_BUYER via shipment.order.buyer_company_id (Viewer: B-27) | 04 §12 | BSHP-01, BSHP-03 (M4) | todo |
| `buyer.disputes.manage` | Open a dispute, add evidence, reply in dispute thread, view dispute | `buyer.owner`, `buyer.manager` | OWN_BUYER via dispute.order.buyer_company_id | 12 Buyer: Confirm delivery / open disputes | — | tests/api/disputes-party.api.test.ts, e2e/security/m5-permission-matrix.spec.ts, e2e/security/m5-impersonation.spec.ts |
| `buyer.finance.view` | View invoices, payment status, clearance status, receipts | `buyer.owner`, `buyer.manager`, `buyer.viewer` | OWN_BUYER | 12 Buyer: Invoices & payments | — | tests/api/finance-invoices-supplier.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `buyer.finance.manage` | Upload payment receipts (FF_PAYMENT_RECEIPTS), manage billing details | `buyer.owner` | OWN_BUYER | 12 Buyer: Invoices & payments (F), WF-028 | — | tests/api/finance-invoices-supplier.api.test.ts (INV-09/10 404 while FF_PAYMENT_RECEIPTS is off) |
| `buyer.reviews.write` | Review supplier on a Completed order (FF_SUPPLIER_REVIEWS) | `buyer.owner`, `buyer.manager` | OWN_BUYER; order.status = Completed | 08 §B Completed | ORD-14 (M4, proposed FF_SUPPLIER_REVIEWS) | todo |
| `supplier.company.view` | View company profile, verification status and public preview | `supplier.owner`, `supplier.manager`, `supplier.sales`, `supplier.logistics`, `supplier.finance`, `supplier.viewer` | OWN_SUPPLIER | 12 Supplier: Company profile & verification | SUP-01, SUP-05 | tests/api/supplier-company.api.test.ts |
| `supplier.company.edit` | Edit non-legal profile: about, logo, cover, photos, factory, capacity, certifications, catalogs, markets | `supplier.owner`, `supplier.manager` | OWN_SUPPLIER | 12 Supplier: Company profile & verification (F/E) | SUP-02 | tests/api/supplier-company.api.test.ts, e2e/security/m1-permission-matrix.spec.ts |
| `supplier.company.legal.manage` | Edit legal fields (legal name, registration, licences) and submit profile for review | `supplier.owner` | OWN_SUPPLIER; locked while under review (BR-VER-08) | 12 Supplier: Company profile & verification (F), 05 §3; F vs E: B-26 | SONB-02, SONB-03, SONB-04; SUP-02 legal fields | tests/api/supplier-onboarding.api.test.ts, tests/api/supplier-company.api.test.ts, e2e/security/m1-permission-matrix.spec.ts |
| `supplier.verification.view` | View verification center, checklist, timeline, admin comments | `supplier.owner`, `supplier.manager`, `supplier.sales`, `supplier.logistics`, `supplier.finance`, `supplier.viewer` | OWN_SUPPLIER | 12, 05 §4 | VER-01 | tests/api/supplier-verification.api.test.ts |
| `supplier.verification.documents.write` | Upload, replace, resubmit verification documents | `supplier.owner`, `supplier.manager` | OWN_SUPPLIER | 12 (F/E), 05 §4 | VER-02, VER-03, VER-04 | tests/api/supplier-verification.api.test.ts, e2e/security/m1-permission-matrix.spec.ts |
| `supplier.verification.submit` | Submit or resubmit the verification case / request a level | `supplier.owner` | OWN_SUPPLIER | 12 (F), 05 §4; F vs E: B-26 | VER-05 | tests/api/supplier-verification.api.test.ts, e2e/security/m1-permission-matrix.spec.ts |
| `supplier.bank.manage` | View masked bank details (last 4) and replace them | `supplier.owner`, `supplier.finance` | OWN_SUPPLIER; full number never displayed (BR-FIN-14) | D-25 J4 | SUP-03, SUP-04 | tests/api/supplier-company.api.test.ts, e2e/security/m1-permission-matrix.spec.ts |
| `supplier.team.manage` | Invite, remove, change roles of supplier team members | `supplier.owner` | OWN_SUPPLIER; cannot remove/demote the last Owner (BR-ACC-04) | 12 Supplier: Team & permissions | TEAM-01..05, TEAM-07 | tests/api/supplier-team.api.test.ts, e2e/security/m1-permission-matrix.spec.ts |
| `supplier.products.view` | List and view own products, revisions, moderation history | `supplier.owner`, `supplier.manager`, `supplier.sales`, `supplier.logistics`, `supplier.finance`, `supplier.viewer` | OWN_SUPPLIER: product.supplier_id | 12 Supplier: Products | PRD-01, PRD-03, PRD-10, HS-06 | tests/api/supplier-products.api.test.ts, e2e/security/m1-permission-matrix.spec.ts |
| `supplier.products.write` | Create, edit, duplicate, save draft, submit for review, fix & resubmit, appeal (FF_MODERATION_APPEALS) | `supplier.owner`, `supplier.manager`, `supplier.sales` | OWN_SUPPLIER | 12 Supplier: Products (F/E) | PRD-02, PRD-04, PRD-05, PRD-09, PRD-16 | tests/api/supplier-products.api.test.ts, tests/api/product-imports-appeals-hs.api.test.ts, e2e/security/m1-permission-matrix.spec.ts |
| `supplier.products.manage` | Archive/unarchive, delete drafts, bulk actions, CSV import (FF_PRODUCT_CSV_IMPORT) | `supplier.owner`, `supplier.manager` | OWN_SUPPLIER | 12 Supplier: Products (F); F vs E: B-26 | PRD-06, PRD-07, PRD-08, PRD-11..15 | tests/api/supplier-products.api.test.ts, tests/api/product-imports-appeals-hs.api.test.ts, e2e/security/m1-permission-matrix.spec.ts |
| `supplier.inquiries.view` | List and read inquiries addressed to the company; list the company's assignable active members (id, name) | `supplier.owner`, `supplier.manager`, `supplier.sales`, `supplier.logistics`, `supplier.viewer` | OWN_SUPPLIER: inquiry.supplier_id | 12 Supplier: Inquiries & RFQs | SINQ-01, SINQ-02, SINQ-03, SINQ-05 (M3); SINQ-13 (M4) | todo |
| `supplier.inquiries.write` | Reply, internal note, assign team member, close, convert to order | `supplier.owner`, `supplier.manager`, `supplier.sales` | OWN_SUPPLIER; assignee must be a member of the same company | 12 Supplier: Inquiries & RFQs (F), 05 §7 | SINQ-04, SINQ-06, SINQ-07 (M3); SINQ-08 convert to order (M4, M4 CTO D7) | todo |
| `supplier.rfqs.view` | Browse RFQ marketplace and RFQ detail (buyer contact hidden before quoting) | `supplier.owner`, `supplier.manager`, `supplier.sales`, `supplier.logistics`, `supplier.viewer` | RFQ_VISIBLE | 12 Supplier: Inquiries & RFQs, 05 §8 | — | todo |
| `supplier.rfqs.write` | Save RFQ, mark Not interested | `supplier.owner`, `supplier.manager`, `supplier.sales` | RFQ_VISIBLE | 12 Supplier: Inquiries & RFQs (F) | — | todo |
| `supplier.quotations.view` | List and view own quotations and version history | `supplier.owner`, `supplier.manager`, `supplier.sales`, `supplier.finance`, `supplier.viewer` | OWN_SUPPLIER: quotation.supplier_id | 12 Supplier: Quotations | — | todo |
| `supplier.quotations.write` | Create, save draft, submit, revise, withdraw; templates (FF_QUOTATION_TEMPLATES) | `supplier.owner`, `supplier.manager`, `supplier.sales` | OWN_SUPPLIER; RFQ quotes also need RFQ_QUOTABLE | 12 Supplier: Quotations (submit/withdraw), 05 §8–9 | — | todo |
| `supplier.orders.view` | List and read company orders | `supplier.owner`, `supplier.manager`, `supplier.sales`, `supplier.logistics`, `supplier.finance`, `supplier.viewer` | OWN_SUPPLIER: order.supplier_id | 12 Supplier: Orders | SORD-01, SORD-02, SORD-11 (M4) | todo |
| `supplier.orders.decide` | Accept or reject an order in Pending Supplier Acceptance | `supplier.owner`, `supplier.manager` | OWN_SUPPLIER | 12 Supplier: Orders (accept/reject) (F); Sales E: B-26 | SORD-03, SORD-04 (M4) | todo |
| `supplier.orders.update` | Request changes, start processing, progress notes, upload PI / CI / inspection documents, mark ready, message buyer, remind buyer | `supplier.owner`, `supplier.manager`, `supplier.sales` | OWN_SUPPLIER | 12 Supplier: Orders (F/E), 05 §10 | SORD-05, SORD-06, SORD-07, SORD-08 (PI, CI, inspection, other), SORD-09, SORD-10, SORD-12 (M4) | todo |
| `supplier.shipments.view` | List and view shipments | `supplier.owner`, `supplier.manager`, `supplier.sales`, `supplier.logistics`, `supplier.finance`, `supplier.viewer` | OWN_SUPPLIER via shipment.order.supplier_id | 12 Supplier: Shipments & tracking | SSHP-01, SSHP-03 (M4) | todo |
| `supplier.shipments.write` | Mark ready, create shipment (at Ready for Shipment, in `Ready`, M4 CTO D4), mark shipped (records Picked Up), tracking / carrier / ETA, status events up to Delivered (M4 CTO D2), delay + new ETA, shipping documents (packing list, B/L, AWB, CoO) | `supplier.owner`, `supplier.manager`, `supplier.logistics` | OWN_SUPPLIER | 12 Supplier: Shipments & tracking (F), 05 §11 | SSHP-02, SSHP-04..07, SORD-08 (shipping kinds), SORD-09 (M4) | todo |
| `supplier.finance.view` | Finance tiles, order payment table, settlements, invoices, statement | `supplier.owner`, `supplier.manager`, `supplier.finance` | OWN_SUPPLIER | 12 Supplier: Finance & settlements | — | tests/api/finance-invoices-supplier.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `supplier.finance.manage` | Export finance statements | `supplier.owner`, `supplier.finance` | OWN_SUPPLIER | 12 Supplier: Finance & settlements (F) | — | tests/api/finance-invoices-supplier.api.test.ts (SFIN-05, FF_EXTRA_EXPORTS), e2e/security/m5-permission-matrix.spec.ts |
| `supplier.disputes.view` | View disputes on company orders | `supplier.owner`, `supplier.manager`, `supplier.sales`, `supplier.logistics`, `supplier.finance` | OWN_SUPPLIER via dispute.order.supplier_id | 12 Supplier: Disputes (respond) | — | tests/api/disputes-party.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `supplier.disputes.respond` | Add evidence and reply in dispute thread | `supplier.owner`, `supplier.manager`, `supplier.sales`, `supplier.logistics` | OWN_SUPPLIER | 12 Supplier: Disputes (respond) (F/E) | — | tests/api/disputes-party.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `supplier.disputes.open` | Open a dispute ("Report issue") on a company order | `supplier.owner`, `supplier.manager` | OWN_SUPPLIER | 05 §10 "Report issue (→ dispute)", 12 (F) | — | tests/api/disputes-party.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `console.admin.access` | Enter the Admin console shell (`/admin/*`); pages still check their own key | `staff.super_admin`, `staff.verification`, `staff.moderator`, `staff.operations`, `staff.finance`, `staff.disputes`, `staff.support` | STAFF_GLOBAL; 2FA verified, session ≤ 30 min idle | 03 §E, 06 §1, 12 | — | todo |
| `console.support.access` | Enter the Support console shell (`/support/*`) | `staff.super_admin`, `staff.verification`, `staff.moderator`, `staff.operations`, `staff.finance`, `staff.disputes`, `staff.support` | STAFF_GLOBAL; 2FA verified | 03 §F, 07 | — | todo |
| `admin.dashboard.view` | Admin dashboard KPIs, charts, alerts | `staff.super_admin`, `staff.verification`, `staff.moderator`, `staff.operations`, `staff.finance`, `staff.disputes` | STAFF_GLOBAL; amounts masked without admin.finance.amounts.view | 12 Staff: Dashboard | — | tests/api/admin-platform.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `support.dashboard.view` | Support dashboard KPIs, my queue, escalations | `staff.super_admin`, `staff.support` | STAFF_GLOBAL | 12 Staff: Dashboard (V support), 07 | — | tests/api/support-tickets.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `admin.users.view` | List and view buyers, supplier users, staff; sessions; linked records | `staff.super_admin`, `staff.verification`, `staff.moderator`, `staff.operations`, `staff.finance`, `staff.disputes`, `staff.support` | STAFF_GLOBAL | 12 Staff: Users: view | AUSR-01, AUSR-02 | tests/api/admin-users.api.test.ts, e2e/security/m1-permission-matrix.spec.ts |
| `admin.users.suspend` | Suspend / reactivate a user (reason required) | `staff.super_admin`, `staff.operations` | STAFF_GLOBAL; not self; staff targets need admin.staff.manage | 12 Staff: Users: suspend / reset access | AUSR-03, AUSR-04, AUSR-08 | tests/api/admin-users.api.test.ts, e2e/security/m1-permission-matrix.spec.ts |
| `admin.users.reset_access` | Send reset link, revoke sessions, reset 2FA | `staff.super_admin`, `staff.operations` | STAFF_GLOBAL; not self | 12 Staff: Users: suspend / reset access | AUSR-05 | tests/api/admin-users.api.test.ts |
| `admin.users.send_reset_link` | Send a password reset link only | `staff.super_admin`, `staff.operations`, `staff.support` | STAFF_GLOBAL; buyer/supplier users only for Support | 12 Staff: Users (Support: reset link only) | AUSR-05 (Support: reset link only) | tests/api/admin-users.api.test.ts |
| `admin.users.impersonate` | Start/end read-only "view as" session for a buyer or supplier user | `staff.super_admin`, `staff.support` | STAFF_GLOBAL; target not staff (B-37); read-only; banner; audit-logged | 12 Rules, CLAUDE.md | IMP-01..03 | tests/api/impersonation.api.test.ts, tests/api/permission-boundaries.api.test.ts |
| `admin.users.export` | Export user list CSV | `staff.super_admin` | STAFF_GLOBAL | 06 §3 (Users F = Super Admin only) | AUSR-07, ASUP-09 (ASUP-09 behind FF_EXTRA_EXPORTS, off) | tests/api/admin-users.api.test.ts, tests/api/admin-suppliers.api.test.ts |
| `admin.staff.manage` | Invite staff, assign role, deactivate, enforce 2FA, roles & permission matrix, custom roles | `staff.super_admin` | STAFF_GLOBAL; cannot remove the last Super Admin | 12 Staff: Staff & roles, 06 §14 | AUSR-06, AUSR-09..13; AUSR-03/04 on staff targets | tests/api/admin-users.api.test.ts, e2e/security/m1-permission-matrix.spec.ts |
| `admin.suppliers.view` | Supplier directory and supplier detail tabs | `staff.super_admin`, `staff.verification`, `staff.moderator`, `staff.operations`, `staff.finance`, `staff.disputes`, `staff.support` | STAFF_GLOBAL (Moderator: B-27) | 12 Staff: Suppliers / Users: view | ASUP-01, ASUP-02, ASUP-06, ASUP-08 | tests/api/admin-suppliers.api.test.ts, e2e/security/m1-permission-matrix.spec.ts |
| `admin.suppliers.decide` | Approve, reject, suspend, reactivate supplier; request info; change level; internal note | `staff.super_admin`, `staff.verification` | STAFF_GLOBAL; reason required for reject/suspend | 12 Staff: Suppliers: approve / suspend, 06 §4 | ASUP-03, ASUP-04, ASUP-05, ASUP-07 | tests/api/admin-suppliers.api.test.ts, e2e/security/m1-permission-matrix.spec.ts |
| `admin.verification.view` | Verification queue, cases, documents (preview/download), history | `staff.super_admin`, `staff.verification`, `staff.moderator`, `staff.operations`, `staff.disputes`, `staff.support` | STAFF_GLOBAL | 12 Staff: Verification queue & documents | VCASE-01..03, VCASE-11..13 | tests/api/verification-console.api.test.ts, e2e/security/m1-permission-matrix.spec.ts |
| `admin.verification.review` | Approve/reject/request info per document; assign, escalate, approve level, compliance notes | `staff.super_admin`, `staff.verification` | STAFF_GLOBAL | 12 Staff: Verification queue & documents (F), 06 §5 | VCASE-04..10; FLAG-06 supplier hits | tests/api/verification-console.api.test.ts, e2e/security/m1-permission-matrix.spec.ts |
| `admin.moderation.view` | Moderation queue and product review view | `staff.super_admin`, `staff.verification`, `staff.moderator`, `staff.operations`, `staff.disputes`, `staff.support` | STAFF_GLOBAL | 12 Staff: Product moderation | MOD-01, MOD-02, MOD-08 | tests/api/product-moderation.api.test.ts, e2e/security/m1-permission-matrix.spec.ts |
| `admin.moderation.decide` | Approve, reject (reason), request changes, reassign category, mark featured; decide appeals | `staff.super_admin`, `staff.moderator` | STAFF_GLOBAL | 12 Staff: Product moderation (F), 06 §6 | MOD-03..07, MOD-09; FLAG-06 product hits | tests/api/product-moderation.api.test.ts, tests/api/product-imports-appeals-hs.api.test.ts, e2e/security/m1-permission-matrix.spec.ts |
| `admin.categories.manage` | Create, edit, reorder, merge, archive categories and attributes; HS mapping (FF_HS_CODE_MAPPING) | `staff.super_admin`, `staff.moderator` | STAFF_GLOBAL | 12 Staff: Categories & taxonomy | ACAT-01..08, HS-01..05, HS-07 | tests/api/admin-categories.api.test.ts, tests/api/product-imports-appeals-hs.api.test.ts, e2e/security/m1-permission-matrix.spec.ts |
| `admin.trade.view` | Inquiry/RFQ/quotation monitoring lists and read-only threads | `staff.super_admin`, `staff.verification`, `staff.moderator`, `staff.operations`, `staff.disputes`, `staff.support` | STAFF_GLOBAL | 12 Staff: Inquiry / RFQ / quote monitoring | — | todo |
| `admin.trade.flag` | Flag / clear flag (spam, off-platform payment attempt, abusive) | `staff.super_admin`, `staff.moderator`, `staff.operations` | STAFF_GLOBAL | 12 (Moderator E (flag)), 06 §8 | — | todo |
| `admin.trade.manage` | Escalate, assign staff, internal notes, close/remove RFQ (reason) | `staff.super_admin`, `staff.operations` | STAFF_GLOBAL | 12 (F), 06 §8 | — | todo |
| `admin.orders.view` | All orders, detail, timeline, documents, linked tickets/disputes | `staff.super_admin`, `staff.verification`, `staff.moderator`, `staff.operations`, `staff.finance`, `staff.disputes`, `staff.support` | STAFF_GLOBAL; amounts masked without admin.finance.amounts.view | 12 Staff: Orders: view | AORD-01, AORD-02, AORD-03 (M4) | todo |
| `admin.orders.intervene` | Force status change, extend deadline, reassign shipment, cancel, unlock documents (reason) | `staff.super_admin`, `staff.operations` | STAFF_GLOBAL | 12 Staff: Orders: manual intervention, 06 §9 | AORD-04, AORD-05, AORD-08, AORD-10, AORD-13; AORD-09, AORD-12 (proposed, flags off) (M4) | todo |
| `admin.orders.hold` | Put order On Hold / release hold (reason) | `staff.super_admin`, `staff.operations`, `staff.disputes` | STAFF_GLOBAL | 12 Staff: Orders: manual intervention (Disputes E (hold)) | AORD-06, AORD-07, AORD-11 (M4) | todo |
| `admin.shipments.view` | Shipment monitoring, detail, exceptions; read Ops delivery evidence (`delivery_evidence`, staff-only, ADR-010 sign-off point 3) | `staff.super_admin`, `staff.operations`, `staff.finance`, `staff.disputes`, `staff.support` | STAFF_GLOBAL | 12 Staff: Shipments | ASHP-01, ASHP-02 (M4) | todo |
| `admin.shipments.manage` | Nudge supplier/buyer, ops note, record shipment events, mark delivered with reason + evidence (may step the order from Ready for Shipment, ADR-010 sign-off point 1), manage exceptions (proposed) | `staff.super_admin`, `staff.operations` | STAFF_GLOBAL | 12 Staff: Shipments (F), 06 §10 | ASHP-03, ASHP-04, ASHP-05; ASHP-06, ASHP-07 (proposed, flags off) (M4) | todo |
| `admin.finance.amounts.view` | See finance-record amounts unmasked (see Masked semantics) | `staff.super_admin`, `staff.finance`, `staff.disputes` | STAFF_GLOBAL | 12 Staff: Finance: amounts (F/V vs M) | — | tests/api/admin-platform.api.test.ts, tests/api/disputes-admin.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `admin.finance.view` | Finance console: dashboard, clearance queue, settlements, invoices, exceptions, reconciliation | `staff.super_admin`, `staff.finance` | STAFF_GLOBAL | 06 §11, 12 Staff: Finance | — | tests/api/finance-payments.api.test.ts, tests/api/finance-settlements.api.test.ts, tests/api/finance-invoices-supplier.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `admin.finance.clear` | Record payment statuses (D-24), clear payment, hold clearance (reason) | `staff.super_admin`, `staff.finance` | STAFF_GLOBAL; clearance requires eligibility (BR-PAY-05) | 12 Staff: Finance: clear / settle / export | — | tests/api/finance-payments.api.test.ts, tests/api/finance-invoices-supplier.api.test.ts, e2e/security/m5-permission-matrix.spec.ts, e2e/security/m5-concurrency.spec.ts |
| `admin.finance.settle` | Create settlement batch, approve (two-person > $50,000), mark paid/failed, retry; reconciliation; adjustments (FF) | `staff.super_admin`, `staff.finance` | STAFF_GLOBAL; second approver ≠ first approver | 12 Staff: Finance: clear / settle / export, 12 Rules | — | tests/api/finance-settlements.api.test.ts, e2e/security/m5-permission-matrix.spec.ts, e2e/security/m5-concurrency.spec.ts |
| `admin.finance.export` | Export settlements, clearances, invoices (CSV/XLSX) | `staff.super_admin`, `staff.finance` | STAFF_GLOBAL | 12 Staff: Finance: clear / settle / export | — | tests/api/finance-settlements.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `admin.finance.refund_record` | Record refund execution against a dispute outcome (payment Refunded / Partially Refunded) | `staff.super_admin`, `staff.finance` | STAFF_GLOBAL; dispute must be Resolved with a refund decision | 12 Staff: Disputes (Finance V (refund exec)), D-06 | — | tests/api/finance-payments.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `admin.disputes.view` | Dispute list and detail, evidence, thread | `staff.super_admin`, `staff.operations`, `staff.finance`, `staff.disputes`, `staff.support` | STAFF_GLOBAL | 12 Staff: Disputes | — | tests/api/disputes-admin.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `admin.disputes.manage` | Assign owner, start investigation, request info, escalate, notes, mediation, record decision, close | `staff.super_admin`, `staff.disputes` | STAFF_GLOBAL | 12 Staff: Disputes: own & decide (F) | — | tests/api/disputes-admin.api.test.ts, e2e/security/m5-permission-matrix.spec.ts, e2e/security/m5-concurrency.spec.ts |
| `support.tickets.view` | View tickets and conversation | `staff.super_admin`, `staff.operations`, `staff.finance`, `staff.disputes`, `staff.support`, `staff.verification`*, `staff.moderator`* | STAFF_GLOBAL; Verification: category Verification; Moderator: category Product listing | 12 Staff: Support tickets | — | tests/api/support-tickets.api.test.ts, e2e/security/m5-permission-matrix.spec.ts, e2e/support/permissions-cron.spec.ts |
| `support.tickets.work` | Reply, internal note, change status, resolve with summary, escalate | `staff.super_admin`, `staff.operations`, `staff.finance`, `staff.disputes`, `staff.support`, `staff.verification`*, `staff.moderator`* | same scope as support.tickets.view | 12 Staff: Support tickets (E/F) | — | tests/api/support-tickets.api.test.ts, e2e/security/m5-permission-matrix.spec.ts, e2e/support/permissions-cron.spec.ts |
| `support.tickets.manage` | Create on behalf, assign, bulk actions, merge, change priority, close, reopen, routing (FF) | `staff.super_admin`, `staff.support` | STAFF_GLOBAL | 12 Staff: Support tickets (F) | — | tests/api/support-tickets.api.test.ts, e2e/security/m5-permission-matrix.spec.ts, e2e/support/permissions-cron.spec.ts |
| `support.lookup` | Customer lookup across buyer, supplier, order, RFQ, inquiry, shipment, ticket | `staff.super_admin`, `staff.support` | STAFF_GLOBAL; amounts masked | 07 Customer lookup | — | tests/api/support-tickets.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `support.kb.view` | Read KB articles (published + drafts) | `staff.super_admin`, `staff.verification`, `staff.moderator`, `staff.operations`, `staff.finance`, `staff.disputes`, `staff.support` | STAFF_GLOBAL | 07, 03 §F | — | tests/api/support-kb-sla.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `support.kb.manage` | Create/edit/publish KB articles and suggested replies (FF_KB_EDITOR) | `staff.super_admin`, `staff.support` | STAFF_GLOBAL | WF-083 (D-10); role assignment: B-27 | — | tests/api/support-kb-sla.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `support.settings.manage` | Support settings, agents, queues, hours, macros, SLA rules (FF_SUPPORT_SETTINGS, FF_SLA_ESCALATION_RULES) | `staff.super_admin` | STAFF_GLOBAL | WF-084, WF-081 (D-10); 12 Staff Settings (Support —) | — | tests/api/support-kb-sla.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `admin.audit.view` | Search audit log, entity timelines, JSON diff | `staff.super_admin`, `staff.operations`, `staff.finance`, `staff.disputes`, `staff.verification`*, `staff.moderator`* | Verification: entity types SupplierCompany, VerificationCase, Document(verification); Moderator: Product, ProductRevision, Category, CategoryAttribute | 12 Staff: Audit logs | — | tests/api/admin-platform.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `admin.audit.export` | Export audit log CSV | `staff.super_admin` | STAFF_GLOBAL | 12 Staff: Audit logs (F), 06 §13 | VCASE-14 (behind FF_EXTRA_EXPORTS, off), AUD-03 | tests/api/verification-console.api.test.ts, tests/api/admin-platform.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `admin.settings.roles` | Roles & permission matrix, custom roles | `staff.super_admin` | STAFF_GLOBAL | 06 §14, 12 Settings | — | tests/api/admin-platform.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `admin.settings.notifications` | Notification templates and sender identity | `staff.super_admin` | STAFF_GLOBAL | 06 §14 | — | tests/api/admin-platform.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `admin.settings.marketplace` | Currencies, default currency, supported countries, featured slots | `staff.super_admin` | STAFF_GLOBAL | 06 §14 | — | tests/api/admin-platform.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `admin.settings.fees` | Platform fee % | `staff.super_admin`, `staff.finance` | STAFF_GLOBAL | 12 Settings (Finance: Marketplace fees) | — | tests/api/admin-platform.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `admin.settings.fx_rates` | USD/BDT display FX rates | `staff.super_admin`, `staff.finance` | STAFF_GLOBAL | D-07, WF-103 | — | tests/api/finance-settlements.api.test.ts (FX-02/03), e2e/security/m5-permission-matrix.spec.ts |
| `admin.settings.orders` | Order automation values (auto-cancel, confirmation window, clearance delay) | `staff.super_admin`, `staff.operations` | STAFF_GLOBAL; editability gated by FF_EDITABLE_ORDER_RULES (B-16) | 12 Settings (Operations: Orders), 06 §14 | — | tests/api/admin-platform.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `admin.settings.verification` | Required documents per level, expiry warning days, grace period; flagging rules (D-09) | `staff.super_admin`, `staff.verification` | STAFF_GLOBAL | 12 Settings (Verification: verification reqs), D-09 | FLAG-01..05 (flagging rules editor, WF-090) | tests/api/product-moderation.api.test.ts, e2e/admin/flag-rules.spec.ts, e2e/security/m1-permission-matrix.spec.ts |
| `admin.settings.categories` | Category defaults, attribute library | `staff.super_admin`, `staff.moderator` | STAFF_GLOBAL | 12 Settings (Moderator: Categories) | — | todo |
| `admin.settings.system` | Maintenance mode, file size limits, rate limits, localization (D-04) | `staff.super_admin` | STAFF_GLOBAL | 06 §14, D-04 | — | tests/api/admin-platform.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
| `admin.settings.security` | Password policy, session timeout, admin IP allowlist, 2FA enforcement | `staff.super_admin` | STAFF_GLOBAL; staff 2FA cannot be disabled | 06 §14, 12 Rules | — | tests/api/admin-platform.api.test.ts, e2e/security/m5-permission-matrix.spec.ts |
## Role × permission matrix
`Y` means granted. `Y*` means granted within an area scope (see the Ownership rule). `—` means not granted. Rows whose roles are "any signed-in user" or "guest + all" show `Y` for every column.

| Action / resource | API IDs | Super Admin | Verification | Moderator | Operations | Finance | Disputes | Support | Sup Owner | Sup Manager | Sup Sales | Sup Logistics | Sup Finance | Sup Viewer | Buy Owner | Buy Manager | Buy Viewer | Ownership rule | Tests |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `public.catalog.view` | CAT-02, VPOL-01 | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | none | M1, tested (files in Permission keys) |
| `account.profile.manage` | — | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | SELF: user_id = actor | todo |
| `account.security.manage` | — | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | SELF | todo |
| `account.notifications.manage` | — | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | SELF: notification.user_id = actor | todo |
| `account.workspace.switch` | — | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | Y | only workspaces with a membership/staff role (D-13) | todo |
| `account.saved.manage` | SAVE-01..07, RECV-01, RECV-02 (M2) | — | — | — | — | — | — | — | — | — | — | — | — | — | Y | Y | Y | SELF: saved_item.user_id = actor | todo |
| `support.tickets.own` | RTKT-01..04 (M2) | — | — | — | — | — | — | — | Y | Y | Y | Y | Y | Y | Y | Y | Y | SELF: ticket.requester_user_id = actor | todo |
| `buyer.company.view` | BUY-01, BUY-03, BTEAM-01 (M2) | — | — | — | — | — | — | — | — | — | — | — | — | — | Y | Y | Y | OWN_BUYER | todo |
| `buyer.company.manage` | BUY-02, BUY-04..06 (M2) | — | — | — | — | — | — | — | — | — | — | — | — | — | Y | — | — | OWN_BUYER | todo |
| `buyer.team.manage` | BTEAM-02..06 (M2) | — | — | — | — | — | — | — | — | — | — | — | — | — | Y | — | — | OWN_BUYER | todo |
| `buyer.inquiries.view` | — | — | — | — | — | — | — | — | — | — | — | — | — | — | Y | Y | Y | OWN_BUYER: inquiry.buyer_company_id | todo |
| `buyer.inquiries.write` | INQ-01 (M2, CTO D1) | — | — | — | — | — | — | — | — | — | — | — | — | — | Y | Y | — | OWN_BUYER | todo |
| `buyer.rfqs.view` | — | — | — | — | — | — | — | — | — | — | — | — | — | — | Y | Y | Y | OWN_BUYER: rfq.buyer_company_id | todo |
| `buyer.rfqs.write` | — | — | — | — | — | — | — | — | — | — | — | — | — | — | Y | Y | — | OWN_BUYER | todo |
| `buyer.quotations.view` | — | — | — | — | — | — | — | — | — | — | — | — | — | — | Y | Y | Y | OWN_BUYER: quotation.buyer_company_id | todo |
| `buyer.quotations.respond` | — | — | — | — | — | — | — | — | — | — | — | — | — | — | Y | Y | — | OWN_BUYER | todo |
| `buyer.quotations.accept` | — | — | — | — | — | — | — | — | — | — | — | — | — | — | Y | Y | — | OWN_BUYER | todo |
| `buyer.orders.view` | — | — | — | — | — | — | — | — | — | — | — | — | — | — | Y | Y | Y | OWN_BUYER: order.buyer_company_id (Viewer: B-27) | todo |
| `buyer.orders.place` | — | — | — | — | — | — | — | — | — | — | — | — | — | — | Y | Y | — | OWN_BUYER | todo |
| `buyer.orders.confirm_delivery` | — | — | — | — | — | — | — | — | — | — | — | — | — | — | Y | Y | — | OWN_BUYER | todo |
| `buyer.shipments.view` | — | — | — | — | — | — | — | — | — | — | — | — | — | — | Y | Y | Y | OWN_BUYER via shipment.order.buyer_company_id (Viewer: B-27) | todo |
| `buyer.disputes.manage` | — | — | — | — | — | — | — | — | — | — | — | — | — | — | Y | Y | — | OWN_BUYER via dispute.order.buyer_company_id | M5, tested (files in Permission keys) |
| `buyer.finance.view` | — | — | — | — | — | — | — | — | — | — | — | — | — | — | Y | Y | Y | OWN_BUYER | M5, tested (files in Permission keys) |
| `buyer.finance.manage` | — | — | — | — | — | — | — | — | — | — | — | — | — | — | Y | — | — | OWN_BUYER | M5, tested (files in Permission keys) |
| `buyer.reviews.write` | — | — | — | — | — | — | — | — | — | — | — | — | — | — | Y | Y | — | OWN_BUYER | todo |
| `supplier.company.view` | SUP-01, SUP-05 | — | — | — | — | — | — | — | Y | Y | Y | Y | Y | Y | — | — | — | OWN_SUPPLIER | M1, tested (files in Permission keys) |
| `supplier.company.edit` | SUP-02 | — | — | — | — | — | — | — | Y | Y | — | — | — | — | — | — | — | OWN_SUPPLIER | M1, tested (files in Permission keys) |
| `supplier.company.legal.manage` | SONB-02, SONB-03, SONB-04; SUP-02 legal fields | — | — | — | — | — | — | — | Y | — | — | — | — | — | — | — | — | OWN_SUPPLIER | M1, tested (files in Permission keys) |
| `supplier.verification.view` | VER-01 | — | — | — | — | — | — | — | Y | Y | Y | Y | Y | Y | — | — | — | OWN_SUPPLIER | M1, tested (files in Permission keys) |
| `supplier.verification.documents.write` | VER-02, VER-03, VER-04 | — | — | — | — | — | — | — | Y | Y | — | — | — | — | — | — | — | OWN_SUPPLIER | M1, tested (files in Permission keys) |
| `supplier.verification.submit` | VER-05 | — | — | — | — | — | — | — | Y | — | — | — | — | — | — | — | — | OWN_SUPPLIER | M1, tested (files in Permission keys) |
| `supplier.bank.manage` | SUP-03, SUP-04 | — | — | — | — | — | — | — | Y | — | — | — | Y | — | — | — | — | OWN_SUPPLIER | M1, tested (files in Permission keys) |
| `supplier.team.manage` | TEAM-01..05, TEAM-07 | — | — | — | — | — | — | — | Y | — | — | — | — | — | — | — | — | OWN_SUPPLIER | M1, tested (files in Permission keys) |
| `supplier.products.view` | PRD-01, PRD-03, PRD-10, HS-06 | — | — | — | — | — | — | — | Y | Y | Y | Y | Y | Y | — | — | — | OWN_SUPPLIER: product.supplier_id | M1, tested (files in Permission keys) |
| `supplier.products.write` | PRD-02, PRD-04, PRD-05, PRD-09, PRD-16 | — | — | — | — | — | — | — | Y | Y | Y | — | — | — | — | — | — | OWN_SUPPLIER | M1, tested (files in Permission keys) |
| `supplier.products.manage` | PRD-06, PRD-07, PRD-08, PRD-11..15 | — | — | — | — | — | — | — | Y | Y | — | — | — | — | — | — | — | OWN_SUPPLIER | M1, tested (files in Permission keys) |
| `supplier.inquiries.view` | — | — | — | — | — | — | — | — | Y | Y | Y | Y | — | Y | — | — | — | OWN_SUPPLIER: inquiry.supplier_id | todo |
| `supplier.inquiries.write` | — | — | — | — | — | — | — | — | Y | Y | Y | — | — | — | — | — | — | OWN_SUPPLIER | todo |
| `supplier.rfqs.view` | — | — | — | — | — | — | — | — | Y | Y | Y | Y | — | Y | — | — | — | RFQ_VISIBLE | todo |
| `supplier.rfqs.write` | — | — | — | — | — | — | — | — | Y | Y | Y | — | — | — | — | — | — | RFQ_VISIBLE | todo |
| `supplier.quotations.view` | — | — | — | — | — | — | — | — | Y | Y | Y | — | Y | Y | — | — | — | OWN_SUPPLIER: quotation.supplier_id | todo |
| `supplier.quotations.write` | — | — | — | — | — | — | — | — | Y | Y | Y | — | — | — | — | — | — | OWN_SUPPLIER | todo |
| `supplier.orders.view` | — | — | — | — | — | — | — | — | Y | Y | Y | Y | Y | Y | — | — | — | OWN_SUPPLIER: order.supplier_id | todo |
| `supplier.orders.decide` | — | — | — | — | — | — | — | — | Y | Y | — | — | — | — | — | — | — | OWN_SUPPLIER | todo |
| `supplier.orders.update` | — | — | — | — | — | — | — | — | Y | Y | Y | — | — | — | — | — | — | OWN_SUPPLIER | todo |
| `supplier.shipments.view` | — | — | — | — | — | — | — | — | Y | Y | Y | Y | Y | Y | — | — | — | OWN_SUPPLIER via shipment.order.supplier_id | todo |
| `supplier.shipments.write` | — | — | — | — | — | — | — | — | Y | Y | — | Y | — | — | — | — | — | OWN_SUPPLIER | todo |
| `supplier.finance.view` | — | — | — | — | — | — | — | — | Y | Y | — | — | Y | — | — | — | — | OWN_SUPPLIER | M5, tested (files in Permission keys) |
| `supplier.finance.manage` | — | — | — | — | — | — | — | — | Y | — | — | — | Y | — | — | — | — | OWN_SUPPLIER | M5, tested (files in Permission keys) |
| `supplier.disputes.view` | — | — | — | — | — | — | — | — | Y | Y | Y | Y | Y | — | — | — | — | OWN_SUPPLIER via dispute.order.supplier_id | M5, tested (files in Permission keys) |
| `supplier.disputes.respond` | — | — | — | — | — | — | — | — | Y | Y | Y | Y | — | — | — | — | — | OWN_SUPPLIER | M5, tested (files in Permission keys) |
| `supplier.disputes.open` | — | — | — | — | — | — | — | — | Y | Y | — | — | — | — | — | — | — | OWN_SUPPLIER | M5, tested (files in Permission keys) |
| `console.admin.access` | — | Y | Y | Y | Y | Y | Y | Y | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | todo |
| `console.support.access` | — | Y | Y | Y | Y | Y | Y | Y | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | todo |
| `admin.dashboard.view` | — | Y | Y | Y | Y | Y | Y | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `support.dashboard.view` | — | Y | — | — | — | — | — | Y | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `admin.users.view` | AUSR-01, AUSR-02 | Y | Y | Y | Y | Y | Y | Y | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M1, tested (files in Permission keys) |
| `admin.users.suspend` | AUSR-03, AUSR-04, AUSR-08 | Y | — | — | Y | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M1, tested (files in Permission keys) |
| `admin.users.reset_access` | AUSR-05 | Y | — | — | Y | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M1, tested (files in Permission keys) |
| `admin.users.send_reset_link` | AUSR-05 (Support: reset link only) | Y | — | — | Y | — | — | Y | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M1, tested (files in Permission keys) |
| `admin.users.impersonate` | IMP-01..03 | Y | — | — | — | — | — | Y | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M1, tested (files in Permission keys) |
| `admin.users.export` | AUSR-07, ASUP-09 (ASUP-09 behind FF_EXTRA_EXPORTS, off) | Y | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M1, tested (files in Permission keys) |
| `admin.staff.manage` | AUSR-06, AUSR-09..13; AUSR-03/04 on staff targets | Y | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M1, tested (files in Permission keys) |
| `admin.suppliers.view` | ASUP-01, ASUP-02, ASUP-06, ASUP-08 | Y | Y | Y | Y | Y | Y | Y | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL (Moderator: B-27) | M1, tested (files in Permission keys) |
| `admin.suppliers.decide` | ASUP-03, ASUP-04, ASUP-05, ASUP-07 | Y | Y | — | — | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M1, tested (files in Permission keys) |
| `admin.verification.view` | VCASE-01..03, VCASE-11..13 | Y | Y | Y | Y | — | Y | Y | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M1, tested (files in Permission keys) |
| `admin.verification.review` | VCASE-04..10; FLAG-06 supplier hits | Y | Y | — | — | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M1, tested (files in Permission keys) |
| `admin.moderation.view` | MOD-01, MOD-02, MOD-08 | Y | Y | Y | Y | — | Y | Y | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M1, tested (files in Permission keys) |
| `admin.moderation.decide` | MOD-03..07, MOD-09; FLAG-06 product hits | Y | — | Y | — | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M1, tested (files in Permission keys) |
| `admin.categories.manage` | ACAT-01..08, HS-01..05, HS-07 | Y | — | Y | — | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M1, tested (files in Permission keys) |
| `admin.trade.view` | — | Y | Y | Y | Y | — | Y | Y | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | todo |
| `admin.trade.flag` | — | Y | — | Y | Y | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | todo |
| `admin.trade.manage` | — | Y | — | — | Y | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | todo |
| `admin.orders.view` | — | Y | Y | Y | Y | Y | Y | Y | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | todo |
| `admin.orders.intervene` | — | Y | — | — | Y | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | todo |
| `admin.orders.hold` | — | Y | — | — | Y | — | Y | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | todo |
| `admin.shipments.view` | — | Y | — | — | Y | Y | Y | Y | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | todo |
| `admin.shipments.manage` | — | Y | — | — | Y | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | todo |
| `admin.finance.amounts.view` | — | Y | — | — | — | Y | Y | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `admin.finance.view` | — | Y | — | — | — | Y | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `admin.finance.clear` | — | Y | — | — | — | Y | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `admin.finance.settle` | — | Y | — | — | — | Y | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `admin.finance.export` | — | Y | — | — | — | Y | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `admin.finance.refund_record` | — | Y | — | — | — | Y | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `admin.disputes.view` | — | Y | — | — | Y | Y | Y | Y | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `admin.disputes.manage` | — | Y | — | — | — | — | Y | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `support.tickets.view` | — | Y | Y* | Y* | Y | Y | Y | Y | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `support.tickets.work` | — | Y | Y* | Y* | Y | Y | Y | Y | — | — | — | — | — | — | — | — | — | same scope as support.tickets.view | M5, tested (files in Permission keys) |
| `support.tickets.manage` | — | Y | — | — | — | — | — | Y | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `support.lookup` | — | Y | — | — | — | — | — | Y | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `support.kb.view` | — | Y | Y | Y | Y | Y | Y | Y | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `support.kb.manage` | — | Y | — | — | — | — | — | Y | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `support.settings.manage` | — | Y | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `admin.audit.view` | — | Y | Y* | Y* | Y | Y | Y | — | — | — | — | — | — | — | — | — | — | Verification: entity types SupplierCompany, VerificationCase, Document(verification) | M5, tested (files in Permission keys) |
| `admin.audit.export` | VCASE-14 (behind FF_EXTRA_EXPORTS, off) | Y | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M1, tested (files in Permission keys) |
| `admin.settings.roles` | — | Y | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `admin.settings.notifications` | — | Y | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `admin.settings.marketplace` | — | Y | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `admin.settings.fees` | — | Y | — | — | — | Y | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `admin.settings.fx_rates` | — | Y | — | — | — | Y | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `admin.settings.orders` | — | Y | — | — | Y | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `admin.settings.verification` | FLAG-01..05 (flagging rules editor, WF-090) | Y | Y | — | — | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M1, tested (files in Permission keys) |
| `admin.settings.categories` | — | Y | — | Y | — | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | todo |
| `admin.settings.system` | — | Y | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
| `admin.settings.security` | — | Y | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | STAFF_GLOBAL | M5, tested (files in Permission keys) |
## Keys per role (for `packages/shared` seeding)
- `staff.super_admin` (Super Admin, 58): `public.catalog.view`, `account.profile.manage`, `account.security.manage`, `account.notifications.manage`, `account.workspace.switch`, `console.admin.access`, `console.support.access`, `admin.dashboard.view`, `support.dashboard.view`, `admin.users.view`, `admin.users.suspend`, `admin.users.reset_access`, `admin.users.send_reset_link`, `admin.users.impersonate`, `admin.users.export`, `admin.staff.manage`, `admin.suppliers.view`, `admin.suppliers.decide`, `admin.verification.view`, `admin.verification.review`, `admin.moderation.view`, `admin.moderation.decide`, `admin.categories.manage`, `admin.trade.view`, `admin.trade.flag`, `admin.trade.manage`, `admin.orders.view`, `admin.orders.intervene`, `admin.orders.hold`, `admin.shipments.view`, `admin.shipments.manage`, `admin.finance.amounts.view`, `admin.finance.view`, `admin.finance.clear`, `admin.finance.settle`, `admin.finance.export`, `admin.finance.refund_record`, `admin.disputes.view`, `admin.disputes.manage`, `support.tickets.view`, `support.tickets.work`, `support.tickets.manage`, `support.lookup`, `support.kb.view`, `support.kb.manage`, `support.settings.manage`, `admin.audit.view`, `admin.audit.export`, `admin.settings.roles`, `admin.settings.notifications`, `admin.settings.marketplace`, `admin.settings.fees`, `admin.settings.fx_rates`, `admin.settings.orders`, `admin.settings.verification`, `admin.settings.categories`, `admin.settings.system`, `admin.settings.security`
- `staff.verification` (Verification, 21): `public.catalog.view`, `account.profile.manage`, `account.security.manage`, `account.notifications.manage`, `account.workspace.switch`, `console.admin.access`, `console.support.access`, `admin.dashboard.view`, `admin.users.view`, `admin.suppliers.view`, `admin.suppliers.decide`, `admin.verification.view`, `admin.verification.review`, `admin.moderation.view`, `admin.trade.view`, `admin.orders.view`, `support.tickets.view`, `support.tickets.work`, `support.kb.view`, `admin.audit.view`, `admin.settings.verification`
- `staff.moderator` (Moderator, 22): `public.catalog.view`, `account.profile.manage`, `account.security.manage`, `account.notifications.manage`, `account.workspace.switch`, `console.admin.access`, `console.support.access`, `admin.dashboard.view`, `admin.users.view`, `admin.suppliers.view`, `admin.verification.view`, `admin.moderation.view`, `admin.moderation.decide`, `admin.categories.manage`, `admin.trade.view`, `admin.trade.flag`, `admin.orders.view`, `support.tickets.view`, `support.tickets.work`, `support.kb.view`, `admin.audit.view`, `admin.settings.categories`
- `staff.operations` (Operations, 29): `public.catalog.view`, `account.profile.manage`, `account.security.manage`, `account.notifications.manage`, `account.workspace.switch`, `console.admin.access`, `console.support.access`, `admin.dashboard.view`, `admin.users.view`, `admin.users.suspend`, `admin.users.reset_access`, `admin.users.send_reset_link`, `admin.suppliers.view`, `admin.verification.view`, `admin.moderation.view`, `admin.trade.view`, `admin.trade.flag`, `admin.trade.manage`, `admin.orders.view`, `admin.orders.intervene`, `admin.orders.hold`, `admin.shipments.view`, `admin.shipments.manage`, `admin.disputes.view`, `support.tickets.view`, `support.tickets.work`, `support.kb.view`, `admin.audit.view`, `admin.settings.orders`
- `staff.finance` (Finance, 25): `public.catalog.view`, `account.profile.manage`, `account.security.manage`, `account.notifications.manage`, `account.workspace.switch`, `console.admin.access`, `console.support.access`, `admin.dashboard.view`, `admin.users.view`, `admin.suppliers.view`, `admin.orders.view`, `admin.shipments.view`, `admin.finance.amounts.view`, `admin.finance.view`, `admin.finance.clear`, `admin.finance.settle`, `admin.finance.export`, `admin.finance.refund_record`, `admin.disputes.view`, `support.tickets.view`, `support.tickets.work`, `support.kb.view`, `admin.audit.view`, `admin.settings.fees`, `admin.settings.fx_rates`
- `staff.disputes` (Disputes, 23): `public.catalog.view`, `account.profile.manage`, `account.security.manage`, `account.notifications.manage`, `account.workspace.switch`, `console.admin.access`, `console.support.access`, `admin.dashboard.view`, `admin.users.view`, `admin.suppliers.view`, `admin.verification.view`, `admin.moderation.view`, `admin.trade.view`, `admin.orders.view`, `admin.orders.hold`, `admin.shipments.view`, `admin.finance.amounts.view`, `admin.disputes.view`, `admin.disputes.manage`, `support.tickets.view`, `support.tickets.work`, `support.kb.view`, `admin.audit.view`
- `staff.support` (Support, 24): `public.catalog.view`, `account.profile.manage`, `account.security.manage`, `account.notifications.manage`, `account.workspace.switch`, `console.admin.access`, `console.support.access`, `support.dashboard.view`, `admin.users.view`, `admin.users.send_reset_link`, `admin.users.impersonate`, `admin.suppliers.view`, `admin.verification.view`, `admin.moderation.view`, `admin.trade.view`, `admin.orders.view`, `admin.shipments.view`, `admin.disputes.view`, `support.tickets.view`, `support.tickets.work`, `support.tickets.manage`, `support.lookup`, `support.kb.view`, `support.kb.manage`
- `supplier.owner` (Sup Owner, 33): `public.catalog.view`, `account.profile.manage`, `account.security.manage`, `account.notifications.manage`, `account.workspace.switch`, `support.tickets.own`, `supplier.company.view`, `supplier.company.edit`, `supplier.company.legal.manage`, `supplier.verification.view`, `supplier.verification.documents.write`, `supplier.verification.submit`, `supplier.bank.manage`, `supplier.team.manage`, `supplier.products.view`, `supplier.products.write`, `supplier.products.manage`, `supplier.inquiries.view`, `supplier.inquiries.write`, `supplier.rfqs.view`, `supplier.rfqs.write`, `supplier.quotations.view`, `supplier.quotations.write`, `supplier.orders.view`, `supplier.orders.decide`, `supplier.orders.update`, `supplier.shipments.view`, `supplier.shipments.write`, `supplier.finance.view`, `supplier.finance.manage`, `supplier.disputes.view`, `supplier.disputes.respond`, `supplier.disputes.open`
- `supplier.manager` (Sup Manager, 28): `public.catalog.view`, `account.profile.manage`, `account.security.manage`, `account.notifications.manage`, `account.workspace.switch`, `support.tickets.own`, `supplier.company.view`, `supplier.company.edit`, `supplier.verification.view`, `supplier.verification.documents.write`, `supplier.products.view`, `supplier.products.write`, `supplier.products.manage`, `supplier.inquiries.view`, `supplier.inquiries.write`, `supplier.rfqs.view`, `supplier.rfqs.write`, `supplier.quotations.view`, `supplier.quotations.write`, `supplier.orders.view`, `supplier.orders.decide`, `supplier.orders.update`, `supplier.shipments.view`, `supplier.shipments.write`, `supplier.finance.view`, `supplier.disputes.view`, `supplier.disputes.respond`, `supplier.disputes.open`
- `supplier.sales` (Sup Sales, 21): `public.catalog.view`, `account.profile.manage`, `account.security.manage`, `account.notifications.manage`, `account.workspace.switch`, `support.tickets.own`, `supplier.company.view`, `supplier.verification.view`, `supplier.products.view`, `supplier.products.write`, `supplier.inquiries.view`, `supplier.inquiries.write`, `supplier.rfqs.view`, `supplier.rfqs.write`, `supplier.quotations.view`, `supplier.quotations.write`, `supplier.orders.view`, `supplier.orders.update`, `supplier.shipments.view`, `supplier.disputes.view`, `supplier.disputes.respond`
- `supplier.logistics` (Sup Logistics, 16): `public.catalog.view`, `account.profile.manage`, `account.security.manage`, `account.notifications.manage`, `account.workspace.switch`, `support.tickets.own`, `supplier.company.view`, `supplier.verification.view`, `supplier.products.view`, `supplier.inquiries.view`, `supplier.rfqs.view`, `supplier.orders.view`, `supplier.shipments.view`, `supplier.shipments.write`, `supplier.disputes.view`, `supplier.disputes.respond`
- `supplier.finance` (Sup Finance, 16): `public.catalog.view`, `account.profile.manage`, `account.security.manage`, `account.notifications.manage`, `account.workspace.switch`, `support.tickets.own`, `supplier.company.view`, `supplier.verification.view`, `supplier.bank.manage`, `supplier.products.view`, `supplier.quotations.view`, `supplier.orders.view`, `supplier.shipments.view`, `supplier.finance.view`, `supplier.finance.manage`, `supplier.disputes.view`
- `supplier.viewer` (Sup Viewer, 14): `public.catalog.view`, `account.profile.manage`, `account.security.manage`, `account.notifications.manage`, `account.workspace.switch`, `support.tickets.own`, `supplier.company.view`, `supplier.verification.view`, `supplier.products.view`, `supplier.inquiries.view`, `supplier.rfqs.view`, `supplier.quotations.view`, `supplier.orders.view`, `supplier.shipments.view`
- `buyer.owner` (Buy Owner, 25): `public.catalog.view`, `account.profile.manage`, `account.security.manage`, `account.notifications.manage`, `account.workspace.switch`, `account.saved.manage`, `support.tickets.own`, `buyer.company.view`, `buyer.company.manage`, `buyer.team.manage`, `buyer.inquiries.view`, `buyer.inquiries.write`, `buyer.rfqs.view`, `buyer.rfqs.write`, `buyer.quotations.view`, `buyer.quotations.respond`, `buyer.quotations.accept`, `buyer.orders.view`, `buyer.orders.place`, `buyer.orders.confirm_delivery`, `buyer.shipments.view`, `buyer.disputes.manage`, `buyer.finance.view`, `buyer.finance.manage`, `buyer.reviews.write`
- `buyer.manager` (Buy Manager, 22): `public.catalog.view`, `account.profile.manage`, `account.security.manage`, `account.notifications.manage`, `account.workspace.switch`, `account.saved.manage`, `support.tickets.own`, `buyer.company.view`, `buyer.inquiries.view`, `buyer.inquiries.write`, `buyer.rfqs.view`, `buyer.rfqs.write`, `buyer.quotations.view`, `buyer.quotations.respond`, `buyer.quotations.accept`, `buyer.orders.view`, `buyer.orders.place`, `buyer.orders.confirm_delivery`, `buyer.shipments.view`, `buyer.disputes.manage`, `buyer.finance.view`, `buyer.reviews.write`
- `buyer.viewer` (Buy Viewer, 14): `public.catalog.view`, `account.profile.manage`, `account.security.manage`, `account.notifications.manage`, `account.workspace.switch`, `account.saved.manage`, `support.tickets.own`, `buyer.company.view`, `buyer.inquiries.view`, `buyer.rfqs.view`, `buyer.quotations.view`, `buyer.orders.view`, `buyer.shipments.view`, `buyer.finance.view`
## Settings ownership (spec 12 "Settings" row)
| Settings section (06 §14) | Key | Roles |
|---|---|---|
| Roles & permissions, Staff accounts | `admin.settings.roles`, `admin.staff.manage` | Super Admin |
| Notifications (templates, sender) | `admin.settings.notifications` | Super Admin |
| Marketplace (currencies, countries, featured slots) | `admin.settings.marketplace` | Super Admin |
| Marketplace fees | `admin.settings.fees` | Super Admin, Finance |
| FX display rates (D-07) | `admin.settings.fx_rates` | Super Admin, Finance |
| Orders (automation values) | `admin.settings.orders` | Super Admin, Operations (read-only in V1, B-16) |
| Verification (requirements, expiry, grace, flagging rules) | `admin.settings.verification` | Super Admin, Verification |
| Categories (defaults, attribute library) | `admin.settings.categories` | Super Admin, Moderator |
| System (maintenance, file limits, rate limits, localization) | `admin.settings.system` | Super Admin |
| Security (password policy, session timeout, IP allowlist, 2FA) | `admin.settings.security` | Super Admin |
| Support settings (D-10, WF-084) | `support.settings.manage` | Super Admin |

## Upload purposes (UPL-01, UPL-02, UPL-06)
Uploads use the existing keys of the area the file belongs to; no upload-specific keys exist (review M0 B3, 29 Nov 2026). UPL-01 needs the key (any one of the keys where a cell lists several) for the caller's **active workspace**: buyer and supplier keys are checked against the active company (OWN_BUYER / OWN_SUPPLIER), staff keys are STAFF_GLOBAL. UPL-02 (complete) and UPL-06 (delete) are allowed to the uploader, or to a member of the upload's company who holds the same key; others in the company get 403, others outside it 404. Reading (UPL-03/04/05) stays with the uploader and the upload's company. `packages/shared/src/uploads.ts` (`PURPOSE_RULES[].permissions`) encodes this table and `uploads.test.ts` re-parses it.

| Purpose | Buyer | Supplier | Admin console | Support console |
|---|---|---|---|---|
| `product_image` | — | `supplier.products.write` | — | — |
| `product_document` | — | `supplier.products.write` | — | — |
| `company_logo` | — | `supplier.company.edit` | — | — |
| `company_cover` | — | `supplier.company.edit` | — | — |
| `company_photo` | — | `supplier.company.edit` | — | — |
| `company_catalog` | — | `supplier.company.edit` | — | — |
| `verification_document` | — | `supplier.verification.documents.write` | — | — |
| `certification` | — | `supplier.verification.documents.write` | — | — |
| `rfq_attachment` | `buyer.rfqs.write` | — | — | — |
| `inquiry_attachment` | `buyer.inquiries.write` | `supplier.inquiries.write` | — | — |
| `quotation_attachment` | — | `supplier.quotations.write` | — | — |
| `order_document` | `buyer.orders.place` | `supplier.orders.update` or `supplier.shipments.write` | `admin.orders.intervene` | — |
| `shipment_document` | — | `supplier.shipments.write` | `admin.shipments.manage` | — |
| `delivery_photo` | `buyer.orders.confirm_delivery` | — | `admin.shipments.manage` | — |
| `order_message_attachment` | `buyer.orders.place` | `supplier.orders.update` | — | — |
| `delivery_evidence` | — | — | `admin.shipments.manage` | — |
| `dispute_evidence` | `buyer.disputes.manage` | `supplier.disputes.respond` | `admin.disputes.manage` | — |
| `invoice_document` | — | — | `admin.finance.clear` | — |
| `ticket_attachment` | `support.tickets.own` | `support.tickets.own` | `support.tickets.work` | `support.tickets.work` |
| `kb_attachment` | — | — | `support.kb.manage` | `support.kb.manage` |
| `category_image` | — | — | `admin.categories.manage` | — |
| `product_import_csv` (FF_PRODUCT_CSV_IMPORT) | — | `supplier.products.manage` | — | — |
| `payment_receipt` (FF_PAYMENT_RECEIPTS) | `buyer.finance.manage` | — | — | — |

**D-31 purpose (B-19, BR-FIN-09).** `payment_receipt` (PDF / JPG / PNG / WEBP, private, audited reads) is attached by INV-10 (WF-028 "Upload a payment receipt"). Company-path view key `buyer.finance.view`; once attached, the buyer company's `buyer.finance.view` members and `admin.finance.view` staff read it through the receipt (UPL-05 `PaymentReceipt` case, finance-access).

**M4 purposes (T4-08).** Upload keys follow the endpoint that attaches the file: `order_document` takes either supplier key because SORD-08 decides per kind (`pi` / `ci` / `inspection` need `supplier.orders.update`, `packing_list` / `bl` / `awb` / `coo` need `supplier.shipments.write`, `other` either), so Logistics uploads the shipping kinds (T4-35b; SORD-08 re-checks the kind against the caller's keys at attach time, and the file must be the caller's own upload); `order_message_attachment` (BR-FILE-03, PDF / JPG / XLSX ≤ 20 MB) is attached by ORD-10 (buyer) and SORD-05 / SORD-12 (supplier); `delivery_evidence` (BR-ORD-15) by ASHP-05 (ASHP-06/07 while their flags are on). Read (UPL-05) view keys for the company path, ADR-009 item 3 as amended by T4-07 (`PURPOSE_RULES[].view`): `order_document` `buyer.orders.view` / `supplier.orders.view`; `shipment_document` `supplier.shipments.view`; `delivery_photo` `buyer.orders.view`; `order_message_attachment` `buyer.orders.view` / `supplier.orders.view`; `delivery_evidence` none (staff-only through the shipment, `admin.shipments.view`; ADR-010 sign-off point 3). All five are private and every read is audited (`AUDITED_DOWNLOAD_PURPOSES`).

A signed-in user with no workspace yet may upload `ticket_attachment` only (SELF: they own the upload and the ticket they open, spec 07 "Create ticket").
