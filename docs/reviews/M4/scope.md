# M4 Orders and fulfilment: scope (milestone start)

Owner: product-analyst. Written 2 Dec 2026 on `m4-fulfilment` (from `develop` @ `a5c064b`, M0–M3 merged; branch head `e3c4786`). Sources: `docs/spec/03 §C–E`, `04 §7, §11, §12`, `05 §2, §7, §10, §11`, `06 §9, §10, §14`, `08 §A, §B, §H, §I, §L`, `09 Orders, shipping, money`, `11 Sample records, Reference lists`, `12`, `13 Phase 4`; `docs/DECISIONS.md` (D-01, D-02, D-05, D-06, D-24, D-26, ADR-005, ADR-007 §8, ADR-008, ADR-009); `docs/GOALS.md` M4; wireframes WF-020…027, 049…052, 068…070, 091…098; `docs/WIREFRAME_INVENTORY.md`, `FEATURE_INVENTORY.md`, `API_INVENTORY.md`, `docs/api/openapi.yaml`, `BUSINESS_RULES.md`, `BLOCKERS.md`, `WORKFLOWS.md`, `ROLES_AND_PERMISSIONS.md`, `TASK_TRACKER.md` (T4-F1…F6), `KNOWN_ISSUES.md`; `packages/shared/src/status-machines.ts`, `feature-flags.ts`, `uploads.ts`, `schemas/m2.ts`; `packages/db/prisma/schema.prisma`; `packages/db/seed/trade.ts`, `ops.ts`; `apps/web/src/components/shell/nav-config.ts`.

This is a planning input, not a review report. It carries no `BLOCKING=` line, and `merge-milestone.sh` does not read it.

## 1. Screens (23 rows: 18 in scope, 5 deferred)
WIREFRAME_INVENTORY has **23** M4 rows (Counts line: M4=23), exactly the GOALS set WF-020–027, WF-049–052, WF-068–070, WF-091–098. Scopes after the rulings: **13 `in`**, **4 `tracking-only`** (WF-020–023, D-01), **1 `manual`** (WF-052, D-02), **5 `deferred`** (WF-092 D-05; WF-093, WF-094 D-02; WF-096, WF-097 D-06). Titles agree across the wireframe files, WIREFRAME_INVENTORY, WIREFRAME_SPEC_MAP and FEATURE_INVENTORY, and every row has owner milestone M4 everywhere. No M4 WF-ID is claimed by another milestone. Cross-milestone references (not conflicts): WF-045 (M3) gains "Convert to order" (SINQ-08, F-ORD-13); WF-004/006/007/019 (M2/M3) gain "Request order" when `FF_RELEASE_M4_ORDERS` flips on; WF-095 was reassigned to the buyer app (C-12); WF-098 is WF-070's detail.

TRACEABILITY had empty link columns for all 23 rows; they are filled on this branch (deferred rows cite their ruling only). Status stays `todo`; qa/CTO set it after verification.

| WF-ID | Wireframe title (file) | Route (inventory) | App / roles | Features | API IDs | Notes, missing items |
|---|---|---|---|---|---|---|
| WF-020 | Cart / Direct Supplier Checkout Entry | `/buyer/orders/new?from=cart` | buyer: owner, manager (view: viewer) | F-ORD-01 | ORD-01, ORD-02, ORD-04, ORD-05 (`status=draft`), CATL-03, FX-01 | **tracking-only (D-01).** No cart entity exists; Draft orders per supplier act as the cart (§9 D6). "Below MOQ" block = B-40 (FF_DIRECT_ORDER_MOQ_CHECK off: warning only). "Move to RFQ" = INQ/RFQ prefill (RFQ-01). "Platform fee $0.00" = B-17 (FF_PLATFORM_FEE off: hidden) |
| WF-021 | Checkout — Review & Shipping Options | `/buyer/orders/new?step=review` | buyer: owner, manager | F-ORD-02 | ORD-02, ORD-06, BUY-03 | Ship-to from the company's addresses (BR-ACC-15). Shipping options "CIF … Quoted later", "Air … Quoted later": no source lets a supplier add freight after acceptance; shipping option = incoterm only, shipping cost 0 "per agreed incoterm" (B-40 default, §9 D6) |
| WF-022 | Checkout — Payment & Confirm | `/buyer/orders/new?step=confirm` | buyer: owner, manager | F-ORD-03 | ORD-02, ORD-03 | Payment terms from BR-PAY-10 values, instructions only (D-01, D-24). "Supplier's bank details are shared after acceptance" = BR-FIN-21 **rejected**: drop the line. "Place Order" = ORD-03 submit → Pending Supplier Acceptance |
| WF-023 | Order Confirmation | `/buyer/orders/:id/confirmation` | buyer: owner, manager, viewer | F-ORD-04 | ORD-06 | "Download Receipt": no receipt exists in V1 (B-19, FF_PAYMENT_RECEIPTS off) → not built. "Continue Shopping" → `/search` |
| WF-024 | Buyer Dashboard | `/buyer` | buyer: owner, manager, viewer | F-ORD-05 | BDASH-01, ORD-05, SAVE-01, RECV-01 | 04 §7 KPI tiles (Active inquiries, Open RFQs, Quotations received, Active orders, Shipments in transit) and "Needs your attention" are spec, not drawn. "Contact Supplier" on saved products = Send inquiry (M2 CTO D1). The M2 dashboard placeholder is replaced |
| WF-025 | Buyer Orders List | `/buyer/orders` | buyer: owner, manager, viewer | F-ORD-06; F-MISC-01 (proposed) | ORD-05 | 04 §11 columns (items, payment status, shipment ETA) and filters (status, supplier, date) are spec, not drawn. "Export CSV" = B-38 (FF_EXTRA_EXPORTS off). "Disputed" badge = `has_open_dispute` (BR-ORD-02) |
| WF-026 | Buyer Order Detail | `/buyer/orders/:id` | buyer: view owner, manager, viewer; act owner, manager | F-ORD-07, 11, 12, 14; F-ORD-17 (proposed) | ORD-06…12, ORD-13 reorder (**to add**), ORD-14 review (**to add, proposed**), UPL-01/02/05 | Advance 30 % / balance 70 % rows = B-13 (FF_PAYMENT_INSTALMENTS off: one payment row). Invoices INV-… with Paid / Partially Paid are M5 (`FF_RELEASE_M5_MONEY_SUPPORT`). "Request Return / Refund" hidden (D-06, BR-ORD-30 rejected). "Raise a Dispute" = WF-105, M5 (hidden while the M5 switch is off). "Download PO": no PO document exists (buyer PO number is text) → not built. Messages tab (BR-ORD-22) and 10-step lifecycle are spec |
| WF-027 | Shipment Tracking | `/buyer/shipments/:id` (+ list, §9 D9) | buyer: view owner, manager, viewer; remind/confirm owner, manager | F-SHP-01 | BSHP-01, BSHP-02, BSHP-03 list (**to add**), CARR-01, ORD-08 | Buyer "Report Delay" is a supplier action (05 §11) → not on the buyer page; buyer gets "Report a problem" (M5). "Vessel", "Transshipment — Colombo" = free-text event location/note (BR-SHP-07). "Tracking events are updated by the supplier and Tenzen operations. Live carrier feeds are not part of V1" matches D-02 |
| WF-049 | Supplier Orders List | `/supplier/orders` | supplier: all six roles (view) | F-ORD-09 | SORD-01 | "AUTO-CANCEL IN 4 DAYS" countdown from `acceptance_deadline` (BR-ORD-05). "SHIP BY 15 DEC": no ship-by field exists (quotation `lead_time_days` only) → shown only with B-84. "BOOK AWB" = D-02 (BR-SHP-10 rejected) → "Create shipment" |
| WF-050 | Supplier Order Detail | `/supplier/orders/:id` | supplier: view all six; decide owner, manager; update owner, manager, sales; ship owner, manager, logistics | F-ORD-10, 11, 12 | SORD-02…12, SSHP-02 | "Create AWB" = D-02 → "Create shipment" (method, carrier, pickup date, 05 §10). "Contact Emma Schneider" and buyer name on an RFQ-born order: §9 D5 (T4-F6). "Forwarder", "Buyer PO" = B-40 (text fields exist in the schema). "Request changes" semantics B-10 (FF_ORDER_CHANGE_REQUESTS off: order message only) |
| WF-051 | Shipping Dashboard | `/supplier/shipments` | supplier: view all six; write owner, manager, logistics | F-SHP-02 | SSHP-01, SORD-01 (To prepare), SSHP-02 | 05 §11 tabs (To prepare · Ready · Shipped · In transit · Delayed · Delivered) are spec, not drawn. "Pick & Pack" = D-05 deferred. "Upload BOL & Mark Shipped" (B/L required) = B-32 default **no document required**. "PDF, JPG or PNG up to 10 MB" = BR-FILE-08 rejected (documents ≤ 20 MB, BR-FILE-02) |
| WF-052 | Shipping Detail / Carrier Integration View | `/supplier/shipments/:id` | supplier: view all six; write owner, manager, logistics | F-SHP-03 | SSHP-03…07, CARR-01 | **manual (D-02):** manual tracking number and events, carrier tracking link (CARR-01 needs a `carriers` table, §5 S6). "Report Exception" = supplier "Report delay" (SSHP-06, BR-SHP-03 reasons); incident records B-32. "Certificate of Origin — Required for EU": no required-documents list exists → not built (B-84) |
| WF-068 | Order Operations Monitor (List + Exceptions) | `/admin/orders` | staff: view all seven roles; flag super_admin, operations | F-ADM-16 | AORD-01, AORD-10, AORD-13 clear flag (**to add**) | Exception column semantics §9 D3 (B-84). Amount column: order totals are not masked (B-28 proposed, implemented) |
| WF-069 | Order Detail (admin) | `/admin/orders/:id` | staff: view all; intervene super_admin, operations; hold + disputes | F-ADM-17 | AORD-02, 04…11, AORD-12 reassign (**to add, proposed**), AORD-13 | "Marked Shipped, B/L uploaded" event is display only (B-32). Payment / clearance amounts masked for staff without `admin.finance.amounts.view` (BR-FIN-11). Linked tickets / disputes are M5 data (empty lists in M4) |
| WF-070 | Shipment Monitoring / Exceptions Dashboard | `/admin/shipments` | staff: super_admin, operations, finance, disputes, support | F-ADM-19 | ASHP-01 | 06 §10 tabs (All · In transit · Delayed · Missing tracking · Delivered · Awaiting confirmation) are spec, not drawn. "On-time Performance" chart = BR-ADM-08 on-time formula (B-23, FF_SUPPLIER_METRICS off: hidden). "Top Exception Causes" = counts of BR-SHP-03 delay reasons (approved data) |
| WF-091 | Order Lifecycle Map | `/admin/orders/lifecycle` | staff: all roles with `admin.orders.view` | F-ADM-18 | AORD-03 | Wireframe captions that contradict rulings: "Accepted — bank details shared" (BR-FIN-21 rejected), "Delivered — POD uploaded" (no POD requirement), "Shipped — AWB / B/L uploaded" (B-32), "Completed — Settled" (B-12), "Disputed — any post-shipment status" (B-11). Use spec 08 §B wording |
| WF-095 | Delivery Confirmation Screen | `/buyer/orders/:id` (confirm delivery view) | buyer: owner, manager (view: viewer) | F-ORD-08 | ORD-06, ORD-08, UPL-01/02 (`delivery_photo`) | Condition Good / Damaged / Short + optional photo (04 §12, BR-ORD-14); consequence of Damaged/Short = B-91. "Proof of Delivery" panel: shows the evidence Ops attached when marking delivered (BR-ORD-15) or a supplier shipment document; "Received by", carton count, seal number are wireframe-only → not built. "Request Return / Refund" hidden (D-06) |
| WF-098 | Shipment Exception / Incident Detail | `/admin/shipments/:id` | staff: view as WF-070; manage super_admin, operations | F-ADM-20; F-ADM-21 (proposed) | ASHP-02…05, ASHP-06/07 (**proposed**, §3), AORD-06 | EXC-… incident records, severity, evidence, incident timeline = B-32 (FF_SHIPMENT_INCIDENTS off) and BR-GEN-20 (EXC- prefix, B-33). With the flag off the page is the shipment detail: carrier/tracking, status history, flags, nudge, ops note, mark delivered (evidence), put order on hold |
| WF-092 | Warehouse Pick & Pack Ops Dashboard | — | — | F-DEF-01 | — | **deferred**, D-05 V2 |
| WF-093 | Carrier Integration / Shipping Partners | — | — | F-DEF-02 | — | **deferred**, D-02 V2 (BR-SHP-10 rejected) |
| WF-094 | AWB Creation / Label Printing | — | — | F-DEF-03 | — | **deferred**, D-02 V2 |
| WF-096 | Return / Refund Request | — | — | F-DEF-04 | — | **deferred**, D-06 (refunds are dispute outcomes, BR-DSP-15) |
| WF-097 | Return / Refund Management | — | — | F-DEF-05 | — | **deferred**, D-06 |

**Spec-only routes in M4 (no WF-ID of their own; built from shared patterns WF-117–128 and spec 10 states):** `/buyer/shipments` list (sidebar "Shipments" already links there behind `FF_RELEASE_M4_ORDERS`; spec 03 §C lists only `/buyer/shipments/:id`; WF-027 draws an "All Shipments" panel, §9 D9), `/buyer/orders/new` step shell for WF-020–022 (one route, three steps), the convert-to-order dialog on WF-045 (`/supplier/inquiries/:id`, WF-121 drawer). Admin settings "Orders" (`/admin/settings/orders`, 06 §14) is M5 (F-ADM-33, gated by `FF_RELEASE_M5_MONEY_SUPPORT`); WF-091 shows the fixed 5 / 7 / 3-day values read-only (B-16).

## 2. Features (FEATURE_INVENTORY)
M4 has **31** feature rows: **24 in, 2 proposed (F-ORD-17 supplier review, FF_SUPPLIER_REVIEWS; F-ADM-21 incident records, FF_SHIPMENT_INCIDENTS), 5 deferred (F-DEF-01…05)**. No row is added: the nine new proposed rules in §4 refine existing features (F-ADM-16/17/19/20, F-ORD-07/08/12, F-SHP-03) and run behind their own flags. F-ORD-15 (CRON-04) and F-ORD-16 (CRON-05) have no screen. M3 features whose M4 entry points flip on with `FF_RELEASE_M4_ORDERS`: F-DISC-04/06/07 ("Request order" on WF-004/006/007), F-INQ-02 (WF-019 "Request order", order links), F-INQ-04 (WF-045 Convert to order, F-ORD-13), F-QT-01/F-RFQ-04 ("Order ORD-… created" becomes a link), F-QT-05 (WF-048 "View Order"), F-SHELL-01/02 (buyer, supplier and admin Orders / Shipments nav, bottom-nav Orders).

## 3. API IDs (API_INVENTORY + `docs/api/openapi.yaml`)
**Contract status.** API_INVENTORY has **56** M4 rows (Counts: M4 = 56), all `todo`. Every one exists in OpenAPI by `x-api-id`: **54 outlines** and **2 full** (CRON-04, CRON-05). Scope today: 45 `in`, 4 `tracking-only` (ORD-01…04), 7 `manual` (CARR-01, SSHP-02…07). Detailing the 54 outlines to `x-detail: full` is the api-architect's first M4 task (contract first).

| Domain | IDs | Count |
|---|---|---|
| Buyer orders (incl. direct order request) | ORD-01…12 | 12 |
| Buyer dashboard | BDASH-01 | 1 |
| Supplier orders | SORD-01…12 | 12 |
| Inquiry convert to order | SINQ-08 | 1 |
| Buyer shipments | BSHP-01, BSHP-02 | 2 |
| Carriers | CARR-01 | 1 |
| Supplier shipments | SSHP-01…07 | 7 |
| Order operations | AORD-01…11 | 11 |
| Shipment operations | ASHP-01…07 | 7 |
| Cron | CRON-04 `orders-auto-cancel`, CRON-05 `orders-auto-confirm` | 2 |

**Already delivered and reused (done):** BQT-06 (order creation on accept, ADR-008 §4; M4 links its result to the order page), UPL-01/02/05 (purposes `order_document`, `shipment_document`, `delivery_photo` are registered in `packages/shared/src/uploads.ts` **without a view key**; ADR-009 item 3 requires one when they ship), NTF-01…04, NPREF-01/02 (event keys `order.status`, `order.rejected`, `order.delivery_confirmed`, `shipment.status`, `shipment.delay`, `payment.status` already exist), CFG-01 (release switches), BUY-03 (ship-to addresses), CATL-03 (product, MOQ, incoterms), FX-01 (`fx_rate_to_usd`), FLAG-* (FlagTarget `order` exists).

**Left by M3 for M4 (all in this scope):** SINQ-08 convert to order (BR-INQ-07, §9 D7); order acceptance SORD-03/04 (BR-ORD-06, BR-NOT-06 accepted / rejected notices); CRON-04 auto-cancel (BR-ORD-05); the RFQ `awarded → closed` trigger on order acceptance (BR-RFQ-12, B-07, FF_RFQ_CLOSE_RULES off, machine row already in `rfqMachine`); BR-ORD-03/04 direct order request path (ORD-01…04); INQ-07 "Request order"/order links in WF-019 (behind the switch); `FF_RELEASE_M4_ORDERS` flip (§9 D11).

**Missing, to add (api-architect, §9 D10):**
| ID | Operation | Scope | Source |
|---|---|---|---|
| ORD-13 | `POST /api/v1/buyer/orders/{orderId}/reorder` (Completed → new Draft with the same items) | in | BR-ORD-19, F-ORD-14, 08 §B |
| ORD-14 | `POST /api/v1/buyer/orders/{orderId}/review` | proposed, FF_SUPPLIER_REVIEWS | BR-ORD-26, B-23, F-ORD-17 |
| BSHP-03 | `GET /api/v1/buyer/shipments` (company shipments list) | in | WF-027 "All Shipments", nav link, §9 D9 |
| AORD-12 | `POST /api/v1/admin/orders/{orderId}/shipments/{shipmentId}/reassign` | proposed, FF_SHIPMENT_REASSIGN | BR-ORD-11 "reassign shipment", BR-SHP-11, B-86 |
| AORD-13 | `POST /api/v1/admin/orders/{orderId}/flags/{flagId}/clear` | in | BR-ORD-23 (Ops flags), AORD-10 has no clear |

With these, M4 has **61** operations: **45 in, 4 tracking-only, 7 manual, 5 proposed** (after the fixes below).

**Inventory fixes (spec 12 and approved rules win):**
| API | Inventory today | Should be |
|---|---|---|
| ASHP-06/07 (shipment exceptions) | scope `in` | `proposed`: incident records = B-32 (FF_SHIPMENT_INCIDENTS); Ops `Exception` flag only = B-84 (FF_ORDER_EXCEPTION_RULES). 404 while both are off |
| AORD-09 unlock documents | scope `in` | `proposed`, FF_ORDER_DOCUMENT_LOCKS (B-85): the action is approved (BR-ORD-11) but has no defined meaning |
| ORD-11 ownership "unlocked documents only" | rule that does not exist | "non-deleted documents of the order and its shipments" (B-85 off-behaviour) |
| ORD-08 confirm delivery "status Delivered" | Delivered only | `In Transit` or `Delivered`, not yet confirmed (BR-ORD-14, WORKFLOWS, `orderMachine` row `in_transit → delivered confirm_delivery`) |
| SORD-05 request changes, SORD-06 start processing | supplier:owner,manager | + sales (`supplier.orders.update`; spec 12 Orders Sales E) |
| SORD-09 mark ready | supplier:owner,manager,logistics | + sales (`supplier.orders.update` **or** `supplier.shipments.write`, WORKFLOWS, `orderMachine`) |
| SORD-12 post order message | supplier:owner,manager,sales,logistics | owner, manager, sales (spec 12 Orders: Logistics V; `supplier.orders.update` "message buyer") |
| SORD-08 order documents | owner,manager,sales,logistics | keep, and state the rule: `supplier.orders.update` (PI, CI, inspection) or `supplier.shipments.write` (packing list, B/L, AWB, CoO) |
| SORD-07 progress notes | entity `Order, ShipmentEvent` | `Order, OrderEvent` (§5 S2): a progress note is not a shipment event |
| CARR-01 | entity `Carrier` | table missing (§5 S6) |
| CRON-04/05 | "sends the notifications from spec 08 L" | name them: BR-NOT-15 (auto-cancel / auto-confirm → buyer and supplier), BR-NOT-08 (auto-confirm also → supplier and Finance); CRON-05 skips `has_open_dispute` (BR-DSP-02) |

**Contract details to write:** ORD-01 body = supplier, product lines (product ID, quantity, unit), adds to the company's Draft for that supplier (§9 D6), 422 for a non-public product (BR-DISC-05) or a suspended supplier (BR-SUP-01); ORD-03 sets `submitted_at`, `acceptance_deadline` = submit + 5 d, `fx_rate_to_usd`, notifies (BR-NOT-06); SINQ-08 body and prefill (§9 D7); SORD-03 returns the order and, with FF_RFQ_CLOSE_RULES on, the closed RFQ; SORD-04 reason required; ORD-07 / AORD-08 reason required, ORD-07 only Draft / Pending Supplier Acceptance (BR-ORD-07), AORD-08 only before Processing (BR-ORD-08); AORD-04 force status: `assertForcedOrderStatus`, reason required, audit before/after; AORD-05 new deadline in the future, reason (≤ 14 d only with FF_ORDER_CHANGE_REQUESTS, B-10); AORD-06/07 hold / release to `on_hold_from_status`; SSHP-02 creates the shipment in `ready` (§9 D4) and 409 `shipment_exists` for a second one (B-87 off); SSHP-04 tracking number / carrier / ETA edits clear `missing_tracking`; SSHP-05 event → order move per BR-ORD-13 in the same transaction; SSHP-06 delay reason ∈ BR-SHP-03 + new ETA; ASHP-05 evidence upload required (BR-ORD-15); BSHP-02 / SORD-10 / ASHP-03 reminders (frequency B-89); every state change returns 409 `invalid_state_transition` outside WORKFLOWS (BR-GEN-01); writes use the effective deadline (§9 D12).

**Release switches (ADR-007 §8).**
- `FF_RELEASE_M4_ORDERS`: M4 ships its targets, so the M4 PR **adds it to `SHIPPED_RELEASES`** in `packages/shared/src/feature-flags.ts` (database overrides stay ignored), exactly as M3 did with `FF_RELEASE_M3_QUOTING`, and `./scripts/verify.sh M4` re-runs the M2 and M3 e2e suites with it on. Entry points that appear (ADR-007 §8 table): WF-007/WF-019 "Request order"; RFQ detail / compare "Order ORD-… created" becomes a link; WF-048 "View Order"; WF-045 "Convert to order"; order links in notifications point at the order pages (new notifications; existing rows keep their quotation link, ADR-008 item 4.7); buyer sidebar Orders and Shipments, bottom-nav Orders; supplier sidebar Orders (WF-049) and Shipping (WF-051); admin sidebar Orders (WF-068) and Shipments (WF-070). M2/M3 e2e specs that assert these hidden are rewritten to assert them visible and their targets rendering (not deleted; the commit message cites this decision). The unit test of `defaultFlagValue` changes to M3 on, M4 on, M5 off.
- `FF_RELEASE_M5_MONEY_SUPPORT` stays **off**. M4 must keep behind it every link to an M5 page: order "Raise a Dispute" / "Report a problem" (WF-105), invoices on WF-026, supplier "View settlement", admin linked disputes/tickets links, `/admin/settings/orders`.
- ADR-007 §8 says the M3/M4 switches "are removed after M4": §9 D11.

## 4. Business rules for M4
**Approved (enforce), 67:**
- General (13): BR-GEN-01 (spec 08 names, 409 outside WORKFLOWS), 02 (ORD-/SHP- IDs), 03/04 (minor units, `fx_rate_to_usd` on direct orders), 05, 06 (**audit row on every order state change**, same transaction), 07 (every write: shipment edits, events, documents, notes, flags, reminders), 09, 11, 12 (Draft order edits carry a version), 14 (confirm dialogs: accept, reject, cancel, confirm delivery, hold, force status, mark delivered), 15 (ORD-/SHP- links in each app), 19
- Order (22): BR-ORD-01, 02, 03 (direct order request path, partial since M3), 04 (one order per supplier), 05 (auto-cancel), 06 (accept / reject with reason), 07 (buyer cancel), 08 (Ops cancel before Processing), 09 (extend deadline), 10 (hold / release), 11 (manual interventions need Operations / Super Admin + reason + audit), 12 (start processing, mark ready), 13 (order follows shipment), 14 (confirm delivery with condition + photo), 15 (Ops mark delivered with evidence), 16 (auto-confirm), 17 (Remind buyer after 3 days), 19 (reorder), 21 (documents + zip), 22 (order message thread), 23 (Ops exception flags), 25 (Draft edit / submit / delete)
- Shipment (8): BR-SHP-01 (machine), 02 (Delayed / Missing Tracking / Exception flags), 03 (delay reasons), 04 (manual tracking + carrier links, D-02), 05 (Missing Tracking + Remind supplier), 06 (methods), 07 (ShipmentEvent per update), 08 (Ops nudge, note, mark delivered)
- Payment (4): BR-PAY-01 (statuses are Finance tracking records, D-24), 02 (no capture), 03 (delivery confirmed → `Pending Clearance`, `clearance_eligible_at` = +3 d; §9 D1), 10 (payment terms values on direct orders)
- Inquiry / RFQ (2): BR-INQ-07 (Convert to order → Draft, inquiry `Converted to Order`), BR-RFQ-13 (buyer anonymity before a quote; §9 D5)
- Supplier (2): BR-SUP-01 (no direct order to a suspended supplier's hidden product), BR-SUP-04 (orders of a suspended supplier continue, flagged in the Ops monitor)
- Dispute (1): BR-DSP-02 (`has_open_dispute` blocks auto-confirm; disputes are opened in M5, CRON-05 must still honour the flag)
- Notifications (8): BR-NOT-06 (order created / **accepted / rejected** → buyer and supplier, rejected also → Operations), 07 (shipment status / delay / tracking added → buyer, delay also → Operations), 08 (delivery confirmed → supplier and Finance), 14 (job failures → Super Admin), 15 (auto-cancel and auto-confirm notices → both parties), 16, 17, 18 (staging sandbox)
- Files (4): BR-FILE-02 (documents pdf ≤ 20 MB), 03 (order message attachments PDF/JPG/XLSX ≤ 20 MB), 05, 06 (order documents and evidence private, served by UPL-05)
- Finance / access (3): BR-FIN-11 (payment amounts masked for staff without `admin.finance.amounts.view`), BR-ACC-15 (ship-to addresses for WF-021), BR-IMP-02 (impersonation read-only on every M4 write)

**Proposed rules M4 depends on, existing (flag off unless stated; off-behaviour uses approved rules only):**
| BR-ID | Rule | Flag | Blocker |
|---|---|---|---|
| BR-ORD-20 | Completed when the settlement is Paid (M5 data) | FF_COMPLETE_ON_SETTLEMENT | B-12 |
| BR-ORD-24 | Request changes = structured message; Extend ≤ 14 days | FF_ORDER_CHANGE_REQUESTS | B-10 |
| BR-ORD-26 | Supplier review on a Completed order (ORD-14) | FF_SUPPLIER_REVIEWS | B-23 |
| BR-ORD-27 | Direct order quantity < MOQ blocks; PO number and forwarder optional | FF_DIRECT_ORDER_MOQ_CHECK | B-40 |
| BR-ORD-31 | 5 / 7 / 3-day values editable | FF_EDITABLE_ORDER_RULES | B-16 |
| BR-ORD-32 | Ship-to snapshot on accept (direct orders choose ship-to on WF-021) | FF_ACCEPT_SHIP_TO | B-69 |
| BR-SHP-09 | Shipment incident records (EXC-), no document needed to mark Shipped | FF_SHIPMENT_INCIDENTS | B-32 |
| BR-PAY-08 | Payment record at order `Accepted` as `Awaiting Payment`; instalments; Pending Clearance needs full receipt | FF_PAYMENT_INSTALMENTS | B-13 (§9 D1) |
| BR-DSP-05 | Dispute window from Accepted; one open dispute per order | FF_DISPUTE_WINDOW_EXTENDED | B-11 |
| BR-INQ-13 | Inquiry `Converted to Order` when an order comes from its quotation (accept path; SINQ-08 is approved BR-INQ-07) | FF_INQUIRY_STATUS_AUTOMATION | B-05 |
| BR-RFQ-12 | RFQ `Awarded` → `Closed` when the order is Accepted (trigger built in SORD-03) | FF_RFQ_CLOSE_RULES | B-07 |
| BR-NOT-19 | Auto-cancel warning 24 h before the deadline | FF_NOTIFY_EXTRA | B-36 |
| BR-FIN-12 | Masking covers finance records only; order totals visible | — (implemented as proposed) | B-28 |
| BR-SUP-06 | Suspended supplier members: only active orders / shipments writable | FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS | B-25 |
| BR-QT-14 | Accepting an inquiry quotation of a suspended supplier refused | FF_SUSPENDED_SUPPLIER_QUOTES | B-79 |
| BR-AUTH-10 | Placing orders needs a verified email (moot while BR-AUTH-09 blocks unverified sign-in) | FF_AUTH_POLICY | B-24 |
| BR-GEN-20 | EXC- display prefix (WF-098) | — | B-33 |
| BR-ADM-08 | On-time delivery metric (WF-070 chart) | FF_SUPPLIER_METRICS | B-23 |

**New proposed rules (added to BUSINESS_RULES.md on this branch, each with a BLOCKERS row and an off flag):**
| BR-ID | Rule | Flag | Blocker |
|---|---|---|---|
| **BR-ORD-33** | Derived order / shipment exceptions (Late acceptance ≤ 48 h before deadline, Production delay past lead time, Shipment delayed incl. ETA passed, Document missing, Payment exception) and the Ops-set shipment `Exception` flag | **FF_ORDER_EXCEPTION_RULES** | **B-84** |
| **BR-ORD-34** | Order documents lock on upload; Ops Unlock allows one delete / replace | **FF_ORDER_DOCUMENT_LOCKS** | **B-85** |
| **BR-ORD-35** | On Hold pauses the 5-day and 7-day timers; held orders refuse party writes (409 `order_on_hold`) | **FF_HOLD_PAUSES_TIMERS** | **B-88** |
| **BR-ORD-36** | Delivery confirmed `Damaged` / `Short` → "Delivery issue" exception + Ops notice + "Report a problem" prompt | **FF_DELIVERY_CONDITION_ALERTS** | **B-91** |
| **BR-SHP-11** | Reassign shipment = move to another order of the same buyer and supplier (AORD-12) | **FF_SHIPMENT_REASSIGN** | **B-86** |
| **BR-SHP-12** | Several shipments per order; order follows the least advanced (off: one shipment per order) | **FF_MULTI_SHIPMENT** | **B-87** |
| **BR-NOT-22** | Reminders / nudges at most once per order per side per 24 h (429 `reminder_too_soon`) | **FF_REMINDER_LIMITS** | **B-89** |
| **BR-NOT-23** | Order notices outside 08 §L (cancel, hold, release, force status, extend, Processing, Ready for Shipment) | **FF_NOTIFY_ORDER_EVENTS** | **B-92** |
| **BR-SUP-07** | A suspended supplier cannot accept a `Pending Supplier Acceptance` order; it auto-cancels | **FF_SUSPENDED_SUPPLIER_ORDERS** | **B-90** |

**Rejected (do not build):** BR-ORD-28 (Draft order confirmed at checkout after award), BR-ORD-29 (Buy Now / Add to Cart with payment), BR-ORD-30 (return / refund requests, WF-026/095/096/097), BR-SHP-10 (carrier integration, AWB, labels), BR-PAY-11 (card / gateway payments), BR-FIN-21 (supplier bank details shared with the buyer, WF-022/091), BR-FILE-08 (10 MB document labels, WF-051). 7 rows.

**New flags** to register in `packages/shared/src/feature-flags.ts` `PROPOSED_FLAGS` and seed `FEATURE_FLAGS` (default off): FF_ORDER_EXCEPTION_RULES, FF_ORDER_DOCUMENT_LOCKS, FF_HOLD_PAUSES_TIMERS, FF_DELIVERY_CONDITION_ALERTS, FF_SHIPMENT_REASSIGN, FF_MULTI_SHIPMENT, FF_REMINDER_LIMITS, FF_NOTIFY_ORDER_EVENTS, FF_SUSPENDED_SUPPLIER_ORDERS. Already registered and used in M4: FF_ORDER_CHANGE_REQUESTS, FF_DIRECT_ORDER_MOQ_CHECK, FF_PAYMENT_INSTALMENTS, FF_SHIPMENT_INCIDENTS, FF_COMPLETE_ON_SETTLEMENT, FF_EDITABLE_ORDER_RULES, FF_DISPUTE_WINDOW_EXTENDED, FF_SUPPLIER_REVIEWS, FF_SUPPLIER_METRICS, FF_EXTRA_EXPORTS, FF_PLATFORM_FEE, FF_PAYMENT_RECEIPTS, FF_NOTIFY_EXTRA, FF_RFQ_CLOSE_RULES, FF_INQUIRY_STATUS_AUTOMATION, FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS, FF_SUSPENDED_SUPPLIER_QUOTES, FF_ACCEPT_SHIP_TO.

**Whole-workflow blockers: none, provided the CTO takes §9 D1.** The GOALS path runs on approved rules with every proposed flag off: order `Pending Supplier Acceptance` → supplier Accept (BR-ORD-06, notices BR-NOT-06) → Start processing → Mark ready (BR-ORD-12) → create shipment, events Picked Up / Departed → `Shipped`, tracking number entered (BR-SHP-04/05) → event In Transit → `In Transit` (BR-ORD-13) → buyer tracks (WF-027) → Confirm delivery (BR-ORD-14) → `Delivered`, confirmed, `clearance_eligible_at` = +3 d (BR-PAY-03); CRON-04 cancels after 5 days (BR-ORD-05), CRON-05 confirms after 7 days (BR-ORD-16), both with BR-NOT-15 notices; the Ops monitor shows the approved signals (§9 D3). The one dependency on a proposed rule is the **payment tracking record** that BR-PAY-03 moves: B-13 (proposed) is the only source for when it is created (§9 D1).

## 5. Status machines (`packages/shared/src/status-machines.ts` vs CLAUDE.md, 08 §B/§H/§I, WORKFLOWS)
**Order (`orderMachine`).** States match CLAUDE.md exactly (10 lifecycle + `cancelled`, `rejected`, `on_hold`; Disputed = `has_open_dispute`). Entry states `draft`, `pending_supplier_acceptance`; terminal `completed`, `cancelled`, `rejected`. Rows present: submit, buyer / Ops / system cancel from Pending Supplier Acceptance, accept, reject, start_processing, Ops cancel from Accepted, mark_ready, ship, in_transit, deliver, confirm_delivery (from `in_transit` only), clear_payment, complete, hold from every holdable status, release to every holdable status; force status is a separate guard (`assertForcedOrderStatus`). Findings:
| # | Finding | Action |
|---|---|---|
| O1 | Confirm delivery from `delivered` (BR-ORD-14 "from In Transit or Delivered") is not a status change: it sets `delivery_confirmed_at` and moves the payment. The machine has no row for it, which is right, but the service must model "Delivered (unconfirmed) → Delivered (confirmed)" as a guarded update (409 when already confirmed) with its own audit action `order.delivery_confirmed` | backend (ADR for the order module, like ADR-008) |
| O2 | Auto-confirm (CRON-05, `system`) is the same non-status update; `auto_confirmed = true` | backend |
| O3 | `in_transit → delivered` is allowed to `supplier.shipments.write` and `admin.shipments.manage` (`deliver`), while 08 §B says Delivered is moved by the Buyer | §9 D2 |
| O4 | `shipped → in_transit` is allowed to supplier and Ops, while 08 §B says Carrier; no carrier feed exists (D-02) | §9 D2 |
| O5 | Release returns to `on_hold_from_status` (column exists, CHECK set only when `on_hold`); the machine lists every target, so the service must assert target = stored prior status | backend; B-88 for timers |
| O6 | Draft has no `on_hold` and no system cancel, matching WORKFLOWS ("Any non-terminal except Draft") | none |
| O7 | Register `order` and `shipment` in `TRANSITION_AUDIT_EVENTS`: `order.submitted|accepted|rejected|cancelled|processing_started|ready_for_shipment|shipped|in_transit|delivered|delivery_confirmed|auto_confirmed|on_hold|released|status_forced|deadline_extended|payment_cleared|completed`, `shipment.created|ready|booked|picked_up|…|delivered|delayed|tracking_added` | backend, api-architect (`x-audit-event`) |

**Shipment (`shipmentMachine`).** States match 08 §H (11 values). Entry state only `preparing`; terminal `delivered`. Delivered is reachable from every state by supplier or Ops; In Transit and later by supplier or Ops; earlier steps by supplier only. Flags (Delayed, Missing Tracking, Exception) are columns, not states (BR-SHP-02). Findings:
| # | Finding | Action |
|---|---|---|
| S1 | 05 §10 creates the shipment at **Ready for Shipment** and WORKFLOWS says "Shipment created / `Ready`", but `ready` is not an entry state | §9 D4: add `ready` as an entry state |
| S2 | BR-ORD-13 mapping: Ready ↔ Ready for Shipment; Picked Up / At Origin Port / Departed ↔ Shipped; In Transit / Arrived / Customs Cleared / Out for Delivery ↔ In Transit; Delivered ↔ Delivered. `booked` and `preparing` have no order counterpart (order stays where it is) | backend: one `orderStatusForShipment()` function, unit-tested per state |
| S3 | A shipment can skip states (for example `ready → picked_up`, `departed → delivered`), and the order must then skip too (`ready_for_shipment → in_transit` is not an order row). The service moves the order through each intermediate order state in one transaction (one audit row each) or the machine gets combined rows | backend ADR; recommendation: step through, so the order timeline stays complete |
| S4 | With several shipments (B-87 on) the order follows the least advanced; off: one shipment per order | B-87 |

**Payment (`paymentMachine`, D-24 tracking only).** States match 08 §I. Findings:
| # | Finding | Action |
|---|---|---|
| P1 | `pending_clearance` is reachable only from `received` (`delivery_confirmed`, system). That encodes B-13's proposed precondition "Pending Clearance requires full receipt" **without its flag**, while approved BR-PAY-03 says delivery confirmed → `Pending Clearance` | §9 D1: add `awaiting → pending_clearance` (`delivery_confirmed`, system); keep the receipt precondition only with FF_PAYMENT_INSTALMENTS on |
| P2 | No source says when the payment row is created | §9 D1 (B-13) |
| P3 | Finance actions (`record_receipt`, `clear`, `hold`, `release`, refunds) are M5 (PAY-03…08) | none in M4; M4 shows the status read-only |

**Already correct, used in M4:** `inquiryMachine` row `INQUIRY_OPEN → converted_order` (`convert_to_order`, `supplier.inquiries.write`, BR-INQ-07, SINQ-08); `rfqMachine` row `awarded → closed` (`order_accepted`, system, FF_RFQ_CLOSE_RULES).

## 6. Entities and migrations
**Already in the schema:** `orders` (all 09 fields plus `acceptance_deadline`, `submitted_at`, `accepted_at`, `delivered_at`, `delivery_confirmed_at`, `auto_confirmed`, `clearance_eligible_at`, `cancelled_at`, `cancel_reason`, `on_hold_from_status`, `on_hold_reason`, `buyer_po_number`, `forwarder_note`, `has_open_dispute`, indexes on `(status, acceptance_deadline)` and `(status, delivered_at)` for the jobs), `order_items`, `shipments` (09 fields plus `etd`, `delayed`, `new_eta`, `missing_tracking`, `exception_type`, `delivery_condition`), `shipment_events` (status, location, `occurred_at`, note, source supplier/admin/carrier, author), `payments` (D-24: amount, received / refunded amounts, status, `clearance_eligible_at`, cleared by, recorded by), `documents` (owner type `order` / `shipment`, kinds `pi`, `ci`, `packing_list`, `bl`, `awb`, `coo`, `inspection`, `other`), `messages` (`ThreadType.order`), `flag_hits` (`FlagTarget.order`), `audit_logs`, `notifications`, `file_objects`, ID counters ORD/SHP. Seed already has spec 11 orders ORD-24018 (In Transit, SHP-7731 Maersk), ORD-24011 (Processing), ORD-23987 (Delivered, unconfirmed), ORD-23950 (Payment Cleared), ORD-23902 (Completed), ORD-24002 (Pending Supplier Acceptance) and the M3 orders created on accept.

**Missing (database-engineer, one M4 migration):**
| # | Gap | Source | Notes |
|---|---|---|---|
| S1 | `orders.inquiry_id` (Convert to order), `orders.version` (ADR-005, ORD-02 Draft edits), `orders.reject_reason`, `rejected_at`, `rejected_by_id`, `cancelled_by_id`, `processing_started_at`, `ready_at`, `shipped_at`, `deadline_extended_at` / `_by_id` / `_reason`, `on_hold_at` (needed by B-88 on), `delivery_photo_file_id` / `delivery_condition` on the order or the confirmation row, `deleted_at` (Draft delete, BR-ORD-25) | BR-INQ-07, BR-GEN-12, BR-ORD-06/07/09/10/14/25 | |
| S2 | **Order timeline / status history**: `order_events (order_id, kind, from_status, to_status, actor_kind, actor_id, actor_company, note, metadata, occurred_at)` written in the same transaction as the audit row; holds status changes, progress notes (SORD-07), document uploads, deadline extensions, holds, reminders | 04 §11 "order timeline (events with actor)", 05 §10, 06 §9 "activity timeline" | §9 D8 (instead of reading `audit_logs`, which carry IP / user agent and staff-only actions) |
| S3 | **Payment-status tracking records** (D-24): the `payments` table exists; add `created_reason` / source, and a unique partial index "one payment row per order" while FF_PAYMENT_INSTALMENTS is off | BR-PAY-01, B-13 | creation timing §9 D1 |
| S4 | **Order exceptions / flags**: manual Ops flags (BR-ORD-23) need a type enum `late_acceptance`, `production_delay`, `shipment_delayed`, `document_missing`, `payment_exception`, `supplier_suspended`, `delivery_issue` (B-91), reason, created by, cleared by / at. Either extend `flag_hits` (target `order`, a new `order_flag_type` column) or add `order_flags`; derived signals (B-84) are computed, not stored | BR-ORD-23, BR-SUP-04, B-84 | database-engineer's choice, recorded in DATABASE_SCHEMA |
| S5 | **Order and shipment staff notes**: `trade_notes` gains `order_id` / `shipment_id` (or a sibling table); `internal_notes` stays supplier / verification | AORD-11, ASHP-04 | |
| S6 | **Carriers**: `carriers (code, name, modes[], tracking_url_template, active)`; seed spec 11 list (Maersk, MSC, CMA CGM, Hapag-Lloyd, ONE, Evergreen, DHL, FedEx, UPS, Emirates SkyCargo); `shipments.carrier_id` nullable next to the free-text `carrier` | CARR-01, 04 §12 "carrier link", D-02, spec 11 Reference lists | the URL template is configuration, not a rule; unknown carrier = text, no link |
| S7 | **Shipment fields**: `exception_reason`, `exception_set_by_id/at` (B-84), `delayed_at`, `tracking_added_at` (BR-NOT-07 "tracking added"), `delivery_evidence_file_ids` (BR-ORD-15), `last_reminded_at` per side (B-89), `vessel` optional (WF-027; or event note). Unique partial index "one shipment per order" while FF_MULTI_SHIPMENT is off | BR-SHP-02/05/07/08, BR-ORD-15, B-87, B-89 | |
| S8 | **Documents**: `version` / `supersedes_id` and `locked` / `unlocked_by_id` / `unlocked_at` / `unlock_reason` (B-85 on); order-document kinds per 04 §11 already exist; spec 11 adds Phytosanitary and Health certificates → `other` with a label | BR-ORD-21, BR-ORD-34 | |
| S9 | `shipment_exceptions` (EXC-) incident table | B-32 | only with FF_SHIPMENT_INCIDENTS; may ship empty (deliberately absent today, DATABASE_SCHEMA) |
| S10 | Upload purposes: add `order_message_attachment` (BR-FILE-03) and `delivery_evidence` (Ops, BR-ORD-15); give `order_document`, `shipment_document`, `delivery_photo` and the two new ones a **view key** (`buyer.orders.view` / `supplier.orders.view` / `admin.orders.view`) | ADR-009 item 3 | closes security L-3 for M4 purposes |

**Seed (spec 11, fictional labels, D-20):** keep the spec 11 order and shipment IDs (wireframe IDs ORD-24031, SHP-7741, MAEU-224518 and companies Padma Home Textiles, Casa Marino, Holland Basics are not spec 11); add an order of each status and side state, a Pending Supplier Acceptance order 4 days old (Late acceptance), a Shipped shipment without a tracking number (Missing Tracking), a Delayed shipment with reason and new ETA, a Delivered order 6 days old (auto-confirm boundary) and one 8 days old with `has_open_dispute` (auto-confirm skipped), an On Hold order, a Draft direct order request, an order of a suspended supplier, order documents of each kind, an order message thread, and payment rows per §9 D1.

## 7. Roles and permissions (ROLES_AND_PERMISSIONS, spec 12)
| Key | Holders | Ownership | M4 APIs |
|---|---|---|---|
| `buyer.orders.view` | buyer owner, manager, viewer (viewer: B-27) | OWN_BUYER | ORD-05, 06, 09, 11, 12, BDASH-01 |
| `buyer.orders.place` | owner, manager | OWN_BUYER | ORD-01…04, 07, 10, 13 (14 flagged, `buyer.reviews.write`) |
| `buyer.orders.confirm_delivery` | owner, manager | OWN_BUYER | ORD-08 |
| `buyer.shipments.view` | owner, manager, viewer | OWN_BUYER via the order | BSHP-01, 03; BSHP-02 needs owner/manager (remind) |
| `supplier.orders.view` | all six supplier roles | OWN_SUPPLIER | SORD-01, 02, 11 |
| `supplier.orders.decide` | owner, manager | OWN_SUPPLIER | SORD-03, 04 |
| `supplier.orders.update` | owner, manager, sales | OWN_SUPPLIER | SORD-05…10, 12 (inventory fixes §3) |
| `supplier.inquiries.write` | owner, manager, sales | OWN_SUPPLIER | SINQ-08 (inventory says owner, manager; ROLES "convert to order" includes sales: api-architect aligns to ROLES) |
| `supplier.shipments.view` / `.write` | view all six; write owner, manager, logistics | OWN_SUPPLIER via the order | SSHP-01, 03 / SSHP-02, 04…07, SORD-08/09 (either key) |
| `admin.orders.view` | all seven staff roles | STAFF_GLOBAL; finance amounts masked without `admin.finance.amounts.view` | AORD-01…03 |
| `admin.orders.intervene` | super_admin, operations | STAFF_GLOBAL | AORD-04, 05, 08, 09 (flagged), 10, 12 (flagged), 13 |
| `admin.orders.hold` | super_admin, operations, disputes | STAFF_GLOBAL | AORD-06, 07, 11 |
| `admin.shipments.view` / `.manage` | view super_admin, operations, finance, disputes, support; manage super_admin, operations | STAFF_GLOBAL | ASHP-01, 02 / ASHP-03…07 |
| `cron` | `CRON_SECRET` | none | CRON-04, CRON-05 |

Cross-cutting: OWN_* failures answer 404 (other company's order, shipment or document); impersonation is read-only (403 `impersonation_read_only` on every M4 write); staff need 2FA within 30 min idle; suspended supplier companies: BR-SUP-04 (orders continue) with B-25 / B-90 off-behaviour; masked payment amounts for supplier roles without `supplier.finance.view` (SORD-02 "payment amounts masked for roles without finance"; order totals stay visible, B-28). Permission tests must cover each role × every M4 endpoint plus cross-tenant 404s (buyer A on buyer B's order and shipment, supplier on another supplier's order, document and photo reads through UPL-05 across companies, viewer confirm → 403, logistics accept → 403, sales create shipment → 403, verification/moderator on `/admin/shipments` → 403, disputes hold → 200 but force status → 403).

## 8. Notifications and email
In-app + email per the BR-NOT-17 matrix, sandboxed on staging (BR-NOT-18), deep links per BR-GEN-15 (order pages now exist). Templates to add to `apps/web/src/server/notify/registry.ts` (event keys already exist):
| Trigger | Recipients | Event key | Rule |
|---|---|---|---|
| Direct order submitted / converted Draft created | buyer and supplier members (Draft: buyer only) | `order.status` | BR-NOT-06 |
| Order accepted | buyer and supplier members | `order.status` | BR-NOT-06 |
| Order rejected (reason) | buyer and supplier members; Operations staff | `order.rejected` / `system.alert` for staff | BR-NOT-06 |
| Shipment status change, tracking added | buyer members | `shipment.status` | BR-NOT-07 |
| Shipment delayed (reason, new ETA) | buyer members; Operations staff | `shipment.delay` | BR-NOT-07 |
| Delivery confirmed (buyer or auto) | supplier members; Finance staff | `order.delivery_confirmed` | BR-NOT-08 |
| Auto-cancel (CRON-04), auto-confirm (CRON-05) | buyer and supplier members | `order.status` | BR-NOT-15 |
| Remind buyer / Remind supplier / Ops nudge | the other party (nudge: the party named) | `order.status` / `shipment.status` | BR-ORD-17, BR-SHP-05, BR-SHP-08 (frequency B-89) |
| Job failure | Super Admin | `system.alert` | BR-NOT-14 |
| Buyer cancel, Ops cancel / hold / release / force status / extend, Processing, Ready for Shipment | as in B-92 | `order.status` | **BR-NOT-23 proposed (B-92), FF_NOTIFY_ORDER_EVENTS off** |
| Auto-cancel warning 24 h before | supplier | `order.status` | BR-NOT-19 proposed (B-36) |
| Delivery issue (Damaged / Short) | Operations | `system.alert` | BR-ORD-36 proposed (B-91) |

"Operations" and "Finance" recipients are staff users holding the role; staff have no `NPREF` matrix today, so staff notices are in-app plus e-mail by default (BR-NOT-17 covers customer users; recorded here, no new rule). M3 notices `order.created_buyer` / `order.created_supplier` switch their links from the quotation to the order pages (ADR-008 item 4.7).

## 9. Carry-overs, gaps, conflicts and decisions
### Carry-overs into M4
| # | Item | Source | What M4 must do |
|---|---|---|---|
| C1 | **T4-F1** batch CRON-03 notifications and outbox writes | performance M3 S8 | Backend + performance; apply the same pattern to CRON-04/05, which fan out to both companies |
| C2 | **T4-F2** ATRD-06 `notes` field collision | T3-29 | api-architect → backend, frontend |
| C3 | **T4-F3** assignable supplier members endpoint | T3-26 | api-architect: contract it (new SINQ ID) or ADR; M4 reuses it for nothing else |
| C4 | **T4-F4** admin-trade uses `quotationMessageSideSql` | reviewer M3 | backend |
| C5 | **T4-F5** M3 should-fix / nits (Perf S1 bundle, N9–N12, UX-8…16) | KNOWN_ISSUES | Perf S1 matters more in M4: the checkout, order detail and shipment forms add client islands; lower the bundle budget after the subpath fix |
| C6 | **T4-F6** when the supplier learns the buyer of an RFQ-born order | security M3 M-1, CTO T3-37 | §9 D5: a source exists (05 §10), no blocker needed |
| C7 | **KNOWN_ISSUES "Back button (M3)"**: the unsaved-changes guard ignores browser Back | KNOWN_ISSUES, BR-RFQ-16 | Intercept `popstate` in the shared guard in M4 (frontend); M4 adds guarded forms (WF-020–022 steps, shipment update form, convert-to-order dialog), each gets an e2e Back check |
| C8 | **B-83** the staging schedule never runs (`schedule` workflows run only from `main`) | BLOCKERS | CRON-04/05 join `staging-cron.yml` (D-26 daily) and are proven locally with the controllable clock; on staging they run by hand until the founder changes the default branch. Not an M4 gate failure (the gate is local) |
| C9 | Security L-3 for M4 upload purposes | ADR-009 item 3 | §6 S10 view keys |
| C10 | B-79 left "what the suspended supplier may do with the order" to M4 | B-79 | B-90 (FF_SUSPENDED_SUPPLIER_ORDERS) |
| C11 | Orders created on staging in M3 have waited in Pending Supplier Acceptance since creation | ADR-008 consequences | The first CRON-04 run cancels every one older than 5 days (staging data only; expected, not a defect) |

### Wireframe vs ruling / spec (ruling wins; spec beats wireframe-only content)
| WF | Wireframe shows | Ruling / source | Build |
|---|---|---|---|
| WF-020…027 | "Buyer Portal", "Cart", "Messages", "Invoices & Receipts" nav, footer contact, © 2025 | BR-ACC-07, D-01, D-18/19, D-23 | M0/M2 shell already applies them; "Cart" = Draft orders (D6) |
| WF-020 | "Buy Now items go straight to checkout" | D-01, BR-ORD-29 rejected | "Request order" adds to the supplier's Draft |
| WF-021 | Freight "Quoted later" options | none; D-01 "review terms + shipping" | Incoterm choice only; no post-acceptance freight (D6) |
| WF-022, WF-091 | "Supplier's bank details are shared after acceptance" | BR-FIN-21 rejected, D-25 J4 | Not shown |
| WF-023 | "Download Receipt" | B-19 | Not built |
| WF-026, WF-095 | "Request Return / Refund" | D-06 | Hidden |
| WF-026 | Instalment rows 30 % / 70 % | B-13 | One payment row (D1) |
| WF-027 | Buyer "Report Delay" | 05 §11 (supplier action) | Not on the buyer page |
| WF-049, WF-050, WF-051 | "Book AWB", "Create AWB", "Pick & Pack" | D-02, D-05 | "Create shipment"; no pick & pack |
| WF-049 | "Ship by" date | no field or source | Only with B-84 (lead time) |
| WF-051, WF-091 | B/L upload required to mark Shipped | B-32 | No document required |
| WF-051 | "up to 10 MB" | BR-FILE-02, BR-FILE-08 rejected | ≤ 20 MB |
| WF-052 | "Certificate of Origin — Required for EU" | none | Not built (B-84) |
| WF-052 | Supplier "Report Exception" | 05 §11 | "Report delay" (SSHP-06); incidents B-32 |
| WF-068 | Exception column ("Auto-cancel in 4d", "ETA slipped", "BOL missing") | 06 §9 flags, triggers undefined | D3 (B-84) |
| WF-070 | On-time chart | B-23 | Hidden while FF_SUPPLIER_METRICS off |
| WF-091 | "Delivered — POD uploaded", "Completed — Settled", "Disputed — any post-shipment status" | 08 §B, B-12, B-11 | Spec 08 §B captions |
| WF-095 | POD scan, received-by, carton count, seal number | 06 §10 "evidence" only | Evidence file only |
| WF-098 | EXC- incident, severity, evidence, incident timeline | B-32, B-33 | FF_SHIPMENT_INCIDENTS off |
| WF-020…098 | Companies and IDs not in spec 11 (Padma Home Textiles, Casa Marino, Holland Basics, ORD-24031, SHP-7741, INV-10231) | D-20 | Seed uses spec 11 companies and IDs |

### New blockers logged (BLOCKERS.md, all `open`, founder)
B-84 order and shipment exception triggers (BR-ORD-33, FF_ORDER_EXCEPTION_RULES) · B-85 order document locks / Unlock documents (BR-ORD-34, FF_ORDER_DOCUMENT_LOCKS) · B-86 reassign shipment (BR-SHP-11, FF_SHIPMENT_REASSIGN) · B-87 several shipments per order (BR-SHP-12, FF_MULTI_SHIPMENT) · B-88 On Hold and the timers (BR-ORD-35, FF_HOLD_PAUSES_TIMERS) · B-89 reminder / nudge frequency (BR-NOT-22, FF_REMINDER_LIMITS) · B-90 pending orders of a suspended supplier (BR-SUP-07, FF_SUSPENDED_SUPPLIER_ORDERS) · B-91 delivery confirmed Damaged / Short (BR-ORD-36, FF_DELIVERY_CONDITION_ALERTS) · B-92 order notices outside 08 §L (BR-NOT-23, FF_NOTIFY_ORDER_EVENTS).

### Decisions needed (CTO)
**D1. When payment-status tracking starts (D-24, BR-PAY-01/03, B-13).** BR-PAY-03 (approved) moves the order's payment to `Pending Clearance` when delivery is confirmed, and WF-025/026/049 show a payment status on every order, but only B-13 (proposed) says when the payment row is created ("at order `Accepted` as `Awaiting Payment`"). The payment machine also requires `received` before `pending_clearance`, which is B-13's proposed precondition applied without its flag (§5 P1). Finance's record-receipt action (PAY-03) is M5.
- (a) Create one payment row (`awaiting`, amount = order total, order currency) in the SORD-03 accept transaction, as the implemented proposed default without a flag (precedent: BR-QT-13 / B-77), because no approved alternative exists and the founder decides B-13. Confirm delivery (buyer or CRON-05) sets `delivery_confirmed_at`, `clearance_eligible_at` = +3 d and moves the payment to `pending_clearance` from `awaiting` or `received` (BR-PAY-03 as written; add the machine row); the "full receipt first" precondition and instalments apply only with FF_PAYMENT_INSTALMENTS on. Pages show payment status read-only; amounts masked per BR-FIN-11 / SORD-02.
- (b) Create the row when the order is created (Pending Supplier Acceptance). Rejected or cancelled orders then carry payment rows that never mean anything.
- (c) No row in M4; Finance creates it in M5. Breaks BR-PAY-03 in M4 and leaves WF-025/026/049 without a status.
- **Recommendation: (a).** It matches WORKFLOWS ("Accept order → payment record (B-13)"), the WF-023 next steps ("Pay per agreed terms" after acceptance) and the seed (ORD-24018 "30 % received"), and it is the smallest step that lets the approved BR-PAY-03 run.

**D2. Who marks an order In Transit and Delivered.** 08 §B names the Carrier for In Transit and the Buyer for Delivered, but D-02 removes carrier feeds; 05 §10/§11 give the supplier "Update shipment status" at Shipped / In Transit and a Delivered status in the 08 §H shipment list; 05 §10 makes the supplier "Await buyer confirmation" at Delivered (so Delivered exists before confirmation); 06 §10 gives Ops "Mark delivered (with evidence)"; the auto-confirm rule needs an unconfirmed Delivered.
- (a) Supplier owner, manager, logistics record shipment events (SSHP-05) up to In Transit…Out for Delivery and Delivered; Operations record events and Mark delivered with evidence (ASHP-05); the order follows BR-ORD-13; the buyer confirms from In Transit or Delivered (BR-ORD-14); the event source `carrier` is unused in V1. A supplier-set Delivered starts the 7-day clock and notifies the buyer (BR-NOT-07), who can confirm or, from M5, report a problem.
- (b) Supplier up to In Transit only; Delivered only by buyer confirmation or Ops Mark delivered. Auto-confirm then works only after Ops acts, and 05 §10 "Await buyer confirmation" never happens for the supplier.
- **Recommendation: (a).** It is what the shared machines, WORKFLOWS, WF-027 ("updated by the supplier and Tenzen operations") and the seed (ORD-23987 Delivered, awaiting confirmation) already assume.

**D3. Which exceptions the ops console shows (WF-068, WF-070, WF-098).** 06 §9 names five order flags and 06 §10 three shipment tabs, but no source defines automatic triggers (B-84).
- (a) With FF_ORDER_EXCEPTION_RULES off, show only what approved rules define: manual Ops flags of the five 06 §9 types (AORD-10/13), "Supplier suspended" (BR-SUP-04), Disputed (`has_open_dispute`), shipment Delayed (supplier report with reason and new ETA, BR-SHP-02/03), Missing Tracking (Shipped / In Transit without tracking number, BR-SHP-05), and the Awaiting confirmation tab (Delivered, unconfirmed, with its auto-confirm date). WF-068 lists orders with any of these first. Build B-84's derived signals behind the flag.
- (b) Build the derived thresholds now without a flag.
- **Recommendation: (a).** The flag names are approved, their triggers are not; (a) follows CLAUDE.md and still gives Flow 4 "monitor orders/shipments (delayed, missing tracking)".

**D4. Shipment creation and the order/shipment mapping.** `shipmentMachine` starts only in `preparing`, while 05 §10 creates the shipment at Ready for Shipment and WORKFLOWS says "Shipment created / `Ready`".
- (a) SORD-09 Mark ready moves the order Processing → Ready for Shipment without a shipment; SSHP-02 "Create shipment" (method, carrier, pickup date; only at Ready for Shipment) creates it in `ready` (add `ready` as an entry state; `preparing` stays for a later use); "Mark shipped" = an event Picked Up / At Origin Port / Departed (order → Shipped), tracking number optional (Missing Tracking otherwise); `booked` keeps the order at Ready for Shipment; skipped shipment states step the order through each intermediate state with one audit row each (§5 S3). WF-051 "To prepare" lists Accepted / Processing orders without a shipment.
- (b) Mark ready auto-creates a shipment. It needs a method, which the supplier has not given yet.
- **Recommendation: (a).**

**D5. When the supplier learns the buyer of an RFQ-born order (T4-F6).** BR-RFQ-13 (05 §8) hides buyer contact "before a quote"; the CTO kept quotation surfaces anonymous after award (T3-37). 05 §10 order detail shows "buyer info", with no status condition.
- (a) Order surfaces (SORD-01/02, WF-049/050, order notifications, order messages) show the buyer company and contact person from order creation (Pending Supplier Acceptance), per 05 §10; quotation surfaces (SQT-01/03, quotation notices) stay anonymous as decided in M3. Record it as a contract note on SORD-02; no blocker (a source exists).
- (b) Company name at Pending Supplier Acceptance, contact only after Accepted. No source; it would need a blocker.
- **Recommendation: (a).** The supplier must know whom it is accepting an order from, and 05 §10 says so.

**D6. Direct order request model (WF-020–023, D-01, BR-ORD-03/04).** No cart entity exists; WF-020 says "each supplier becomes a separate order".
- (a) "Request order" (WF-004/006/007/019) adds a line to the buyer company's Draft order for that supplier, creating it if none exists (ORD-01); WF-020 lists the company's Draft orders grouped per supplier (ORD-05 `status=draft`); WF-021 sets ship-to (BUY-03 addresses) and incoterm (free choice from the incoterm list; product incoterms first only with B-40); shipping cost 0 "per agreed incoterm" (no post-acceptance freight); WF-022 picks payment terms (BR-PAY-10) and Place order = ORD-03 submit per supplier → Pending Supplier Acceptance, deadline submit + 5 d; WF-023 shows the created order(s); MOQ is a warning (B-40 off).
- (b) A separate persisted cart entity converted to orders at checkout. Adds a model with no spec source.
- **Recommendation: (a).** Draft is the spec's own pre-submission state (08 §B "Buyer: Edit, Submit, Delete"; WF-091 "Buyer builds order (cart / awarded quote)").

**D7. Convert inquiry to order (SINQ-08, BR-INQ-07).** The rule says "creates a Draft order for the buyer to confirm"; no source says what the Draft contains.
- (a) The supplier enters lines (product, quantity, unit, unit price), currency, incoterm and payment terms, prefilled from the inquiry's product and quantity and, when one exists, its latest non-draft quotation (linked through `orders.quotation_id`, which stays unchanged); the Draft is visible to both companies, the inquiry becomes `Converted to Order` (one audit row each), the buyer is notified (BR-NOT-06); the buyer edits, submits or deletes it (BR-ORD-25); after submit it follows the normal path (Pending Supplier Acceptance → supplier Accept, 08 §B). A second conversion of the same inquiry is 409.
- (b) Require an open quotation and treat conversion as accepting it. Merges two approved actions and bypasses the buyer's accept.
- **Recommendation: (a).** It uses only approved states and rules and keeps the buyer's confirmation.

**D8. Order timeline storage.** 04 §11 and 06 §9 need a party-visible timeline "with actor".
- (a) New `order_events` table written in the same transaction as each audit row (§6 S2); buyer and supplier see party events, staff also see notes and interventions; `audit_logs` stays the staff audit trail.
- (b) Read the timeline from `audit_logs`. Exposes IP / user agent fields unless filtered, mixes staff-only actions, and couples a party UI to an append-only compliance table.
- **Recommendation: (a).**

**D9. Buyer "Shipments" navigation.** The buyer sidebar already links `/buyer/shipments`; spec 03 §C lists only `/buyer/shipments/:id`; WF-027 draws an "All Shipments" panel.
- (a) Build `/buyer/shipments` as the list half of WF-027 (spec-only route, shared list pattern) with BSHP-03.
- (b) Point the link at `/buyer/orders` filtered to shipped statuses.
- (c) Remove the link.
- **Recommendation: (a).** The panel is drawn in the approved wireframe, and it keeps the M3 rule "no visible nav link returns 404" (`nav-no-404.spec.ts`).

**D10. API fixes for the api-architect.** Add ORD-13, BSHP-03, AORD-13 (in) and ORD-14, AORD-12 (proposed); move ASHP-06/07 and AORD-09 to proposed; apply the role and ownership fixes in §3 (SORD-05/06/09/12, ORD-08, ORD-11, SINQ-08 roles to ROLES); write the contract details in §3; detail all 54 outlines before implementation.
- **Recommendation: accept.**

**D11. Release switch and M3 hand-offs.** (a) The M4 PR adds `FF_RELEASE_M4_ORDERS` to `SHIPPED_RELEASES`; the M2/M3 e2e suites re-run with it on and specs asserting hidden entry points are rewritten; new order notifications link to order pages; the RFQ `awarded → closed` trigger lands in SORD-03 behind FF_RFQ_CLOSE_RULES (off: the RFQ stays Awarded and the buyer closes it with RFQ-08); both M3/M4 switches are removed in the first M5 task (not in the M4 PR, so the M4 regression proves the flip). (b) Remove both switches in the M4 PR.
- **Recommendation: (a).** Smaller diff, and the switch-on regression stays visible in the M4 gate.

**D12. Job timing and late writes.** CRON-04/05 run daily (D-26; and not at all on staging until B-83). (a) CRON-04/05 are pure functions of the `at` clock (`CronNow`), batch with `FOR UPDATE SKIP LOCKED` like ADR-008 item 5, are idempotent, and join `staging-cron.yml`; writes apply the effective deadline: SORD-03 accept after `acceptance_deadline` is 409 `invalid_state_transition` (`effectiveStatus: cancelled`) before the job runs; buyer confirm after the 7-day window still succeeds (same outcome as auto-confirm, `auto_confirmed = false`). (b) Trust the daily job only. A supplier could accept an order that is already past its deadline.
- **Recommendation: (a)**, mirroring ADR-008 item 6 for quotations.

## 10. Journeys (spec 08 §A, WORKFLOWS, GOALS)
J1 and J3 are due by **M5** (`trace-check` JOURNEYS map: J1 5, J3 5); M4 must make their order and shipment steps work:
| Journey | Steps that must work by M4 | Steps left for M5 |
|---|---|---|
| J1 | 1–9 (regression: M2 discovery, M3 inquiry → quotation → accept) and **10** supplier Accept order + start processing (WF-050), **11** mark ready, create shipment, mark shipped, add tracking, update status (WF-051/052), **12** buyer tracks (WF-027), **13** Confirm delivery → Delivered, confirmed, payment `Pending Clearance`, eligible in 3 days (WF-095/026) | 14 Finance clears (WF-071), 15 Completed (B-12) |
| J2 | step 9 "See order `/buyer/orders/:id`" (WF-023/025), moved to M4 by M3 CTO D2: now a real link | — (J2 passed in M3) |
| J3 | 9 (regression) and **10** accept order, process, ship, add tracking (WF-049–052); **11** first half: delivery confirmed (WF-095) | 11 second half (Finance clears), 12 settlement, 13 supplier finance |
| J4 | **6** Operations monitor orders / shipments, hold an order, nudge on delay (WF-068/069/070/098) | 2, 7, 8, 9 (M5) |

**Tags.** Keep `@J1` and `@J3` for the full M5 journeys (M3 precedent: `m3-inquiry-quotation.spec.ts` carries WF tags only, "`@J1` stays with M5"). M4 adds `e2e/journeys/m4-fulfilment.spec.ts`, tagged with its WF-IDs (`@WF-050 @WF-051 @WF-052 @WF-027 @WF-095 @WF-026 …`): (1) the GOALS path from an accepted quotation to confirmed delivery, including tracking number and a document; (2) direct order request WF-020 → 023 → supplier reject with reason (BR-NOT-06 rejected → Ops); (3) CRON-04 and CRON-05 with the controllable clock (5-day cancel, 7-day confirm, open-dispute skip); (4) Ops monitor shows the approved exceptions and holds an order. `@J2` must still pass with step 9 now following the order link. The M5 `@J1`/`@J3` specs then extend these.

## 11. Out of scope for M4
| Item | Why | Milestone |
|---|---|---|
| Finance record receipt, clear payment, hold clearance, settlements, invoices (PAY-*, STL-*, INV-*, WF-028, 053, 071, 099–102) | GOALS M5 | M5 |
| Clearance-eligibility job CRON-06 | 3-day rule runs on Finance data | M5 |
| Disputes: Report a problem / Report issue, dispute intake (WF-105), `has_open_dispute` set and cleared | GOALS M5 (M4 only reads the flag) | M5 |
| Admin settings Orders (06 §14), admin dashboard KPIs (WF-058) | F-ADM-33, GOALS M5 | M5 |
| Support lookup of orders / shipments (TKT-14) | Support console | M5 |
| Notification centre pages | WF-055, WF-114 list page | M5 |
| Carrier APIs, AWB creation, labels (WF-093/094), pick & pack (WF-092) | D-02, D-05 | V2 |
| Returns / refunds (WF-096/097), refund buttons | D-06 (refunds are dispute outcomes) | not V1 |
| Payment capture, gateways, escrow, buyer receipt upload | D-01, D-07, D-24, B-19 | never in V1 / founder |
| Supplier reviews, trust score, on-time metrics | B-23 flags off | founder |
| GA4 / Meta purchase events | D-11 | post-V1 |

## 12. Milestone-end check (to run before the M4 gate)
- Every in-scope WF-ID in §1 (18) is `Done` with evidence and an `@WF-xxx` test; the five deferred rows stay out of the gates.
- `e2e/journeys/m4-fulfilment.spec.ts` (§10) passes; `@J2` passes with the order link.
- Every M4 API row is `done` with tests, including the rows added by D10; proposed rows answer 404 with their flag off.
- Every order and shipment state change is server-enforced (409 outside WORKFLOWS) and writes an AuditLog row (and an order event, D8) in the same transaction; shipment events move the order per BR-ORD-13.
- CRON-04 and CRON-05 are covered with a controllable clock (boundaries at 5 d / 7 d, extended deadline, open dispute, held order with FF_HOLD_PAUSES_TIMERS off), are idempotent and join `staging-cron.yml`.
- Every proposed rule in §4 runs with its flag off; `FF_RELEASE_M4_ORDERS` is on in code and the M2 and M3 e2e suites pass with it on; `FF_RELEASE_M5_MONEY_SUPPORT` stays off and no M4 screen links to an M5 page (`nav-no-404.spec.ts`).
- Permission tests per §7, including cross-company document reads through UPL-05 with the new view keys.
- The Back-button guard (C7) is fixed and tested.
- M1, M2 and M3 still pass (`./scripts/verify.sh M1`, `M2`, `M3`).
- Nothing listed here has been silently dropped. Any descoping needs a DECISIONS entry.

## CTO decisions (2 Dec 2026)
I accept all twelve recommendations in §9 as written (option (a) each time). Notes:
- **D1 Payment tracking start:** when the supplier accepts the order, the system creates one `awaiting` payment tracking record (D-24: tracking only, no money moves).
  - Delivery confirmation moves the record to `pending_clearance`, from `awaiting` or `received`.
  - The "full receipt first" path (B-13) applies only with `FF_PAYMENT_INSTALMENTS` on. The payment machine must be corrected so the approved BR-PAY-03 holds while that flag is off.
  - Clearance (3 days after confirmation; held by an open dispute) is M5.
- **D2 Shipment events:** supplier owner, manager and logistics record events up to Delivered. Operations may mark an order delivered, with evidence. The buyer confirms delivery from In Transit or Delivered. No carrier feed exists (D-02).
  - The order machine keeps the fixed CLAUDE.md sequence. Who may make each move is recorded in the machine's actors and enforced on the server.
- **D3 Ops exceptions:** only exceptions that come from approved rules or manual flags. Automatic thresholds stay behind `FF_ORDER_EXCEPTION_RULES` (off, B-84).
- **D4 Shipment creation:** a shipment is created in `ready` when the order reaches Ready for Shipment. The shipment machine must allow that initial state, and the order still steps through every intermediate status.
- **D5 Buyer identity on RFQ orders (T4-F6):** order pages show the buyer's company and contact from order creation (spec 05 §10). Quotation pages stay anonymous, as the M3 decision said.
- **D6 Direct order request:** each supplier's Draft order acts as the cart. Place order moves each Draft to Pending Supplier Acceptance, with a 5-day deadline.
- **D7 Convert inquiry to order (SINQ-08, INQ-07):** the supplier creates a Draft, prefilled from the inquiry's latest quotation. The buyer then edits or submits it as in D6.
- **D8 Timeline:** a new `order_events` table. Every order and shipment state change still writes its `audit_logs` row too (CLAUDE.md).
- **D9 `/buyer/shipments`:** built as a list (BSHP-03), so the sidebar link no longer leads nowhere (M3 D4 rule: no nav link may 404).
- **D10 API changes:** the additions and role/ownership fixes in §3 are accepted. `api-architect` writes them into OpenAPI before anyone implements them.
- **D11 Release switch:**
  - The M4 branch turns `FF_RELEASE_M4_ORDERS` on (ADR-007 §8 amendment, as M3 did). The full M0–M3 suite is re-run with it on.
  - RFQ awarded → closed happens on SORD-03 accept, behind `FF_RFQ_CLOSE_RULES` (B-07).
  - Both release switches are removed in the first M5 task.
- **D12 Deadlines:** every write checks the effective deadline on the server, so a late accept gets a 409 even if CRON-04 has not run yet. CRON-04 (auto-cancel at 5 days) and CRON-05 (auto-confirm at 7 days) use the controllable test clock.
- **Journeys:** `e2e/journeys/m4-fulfilment.spec.ts` covers J1 steps 10–13, J3 step 10 and J4 step 6, tagged with WF-IDs. The `@J1`/`@J3`/`@J4` tags stay reserved for the full M5 journeys.
- **Blockers B-84…B-92:** proposed defaults behind off flags. They are mirrored as `blocker:founder` issues in one batch, because each needs a founder rule.
- **Carry-overs:**
  - T4-F1…F6 and the "Back button (M3)" known issue are M4 tasks.
  - The Back-button fix goes into the shared unsaved-changes guard: popstate interception.
