# Business workflows

Owner: product-analyst. Source: spec 08 (journeys A, state machines B–K, notifications L), with actions from specs 04–07, permissions from `docs/ROLES_AND_PERMISSIONS.md`, and rules from `docs/BUSINESS_RULES.md`. Written 29 Nov 2026 on `m0-foundations`.

Conventions:
- **Every transition** writes an AuditLog row in the same transaction (BR-GEN-06) and checks the actor's permission and ownership (BR-GEN-09). A transition not listed here is rejected with 409 (BR-GEN-01).
- **Notify** names recipients per spec 08 §L (BR-NOT-01…15). "Ops", "Finance", "Disputes", "Verification" and "Support" mean the staff role group.
- **Timers** run in scheduled jobs with the injectable clock (F-PLAT-07). `system` is the job actor.
- Rows marked *(proposed, B-xx)* run only when their flag is on.
- **M5 sync (3 Dec 2026, T5-01):** the Order clear / complete rows and the Payment, Settlement, Dispute and Support ticket tables carry the M5 CTO decisions D2–D9 (`docs/reviews/M5/scope.md` §9; ADR-011 records the implementation). Escalate and assign owner are non-status updates; a settlement's first approval above $50,000 is a non-status update.
- **M5 docs sync (4 Dec 2026, T5-29):** this adds the T5-28 fix-loop behaviour: a hold from Payment Received is rebased on delivery confirmation, PAY-08 is refused inside an unpaid settlement, the two-person bar uses the frozen order rates, and escalation-rule reassign is notify-only. Journeys J1 / J3 / J4 now point to their M5 specs.

## Journeys (acceptance flows, spec 08 §A + GOALS)
| Journey | Steps | Roles | WF-IDs | API IDs | E2E tag | Must pass by | Status |
|---|---|---|---|---|---|---|---|
| J1 | buyer search → product → supplier → inquiry → quotation → order → shipment tracking → delivery → payment clearance → completed | buyer.owner, supplier.owner/sales/logistics, staff.finance, system | WF-003, WF-113, WF-006, WF-007, WF-009, WF-019, WF-045, WF-047, WF-018, WF-118, WF-023, WF-050, WF-051, WF-052, WF-027, WF-095, WF-026, WF-071, WF-053 | TBD (api-architect) | @J1 | M5 | passing (T5-26, `13d71bb`): M5 steps (confirm delivery → +3 d eligible → Finance clears → Payment Cleared → Completed, notices) in `e2e/journeys/m5-j1-buyer.spec.ts`; earlier steps in `m2-discovery`, `m3-inquiry-quotation`, `m4-fulfilment` (all tagged `@J1`); controllable clock, chromium-1280 for the time-moving steps. The M5 gate (T5-30) has not run yet |
| J2 | RFQ → supplier quotes → compare → revise/accept → order | buyer.owner, 2 × supplier.sales, staff.operations (monitor) | WF-014, WF-015, WF-016, WF-017, WF-046, WF-047, WF-048, WF-018, WF-118, WF-067; step 9 WF-023, WF-025 in M4 (CTO D2, M3 scope) | RFQ-01, RFQ-02, RFQ-03, RFQ-05, RFQ-06, RFQ-07, SRFQ-01, SQT-02, SQT-04, SQT-05, SQT-07, BQT-03, BQT-04, BQT-06; CRON-02, CRON-03 | @J2 | M3 | passing locally: `e2e/journeys/m3-rfq-award.spec.ts` (steps 1-8 at 375 + 1280 px; order, audit and notifications asserted in the DB per CTO D2; CRON-02/03 with the `now` test clock), T3-35 f6259e5, 3/3 local runs; step 10 (WF-067 monitor) is not part of this spec; remote run skips until trade-fixture reset exists (B-54) |
| J3 | supplier onboarding → verification → products → moderation → inquiries → quote → accept order → ship → clearance → settlement | supplier.owner, staff.verification, staff.moderator, buyer.owner, staff.finance | WF-131, WF-031, WF-032, WF-033, WF-034, WF-085, WF-062, WF-086, WF-087, WF-040, WF-038, WF-063, WF-064, WF-039, WF-044, WF-045, WF-046, WF-047, WF-049, WF-050, WF-051, WF-052, WF-053, WF-054, WF-071, WF-102 | TBD (api-architect) | @J3 | M5 | passing (T5-26, `13d71bb`): M5 steps (clearance, settlement above $50,000 with two Finance approvers, mark paid, supplier payout history) in `e2e/journeys/m5-j3-supplier.spec.ts`; earlier steps in `m1-supply` and `m4-fulfilment` (tagged `@J3`). The M5 gate (T5-30) has not run yet |
| J4 | admin operations: verification, moderation, monitoring, orders/shipments, disputes, tickets, audit | staff.super_admin, verification, moderator, operations, disputes, support | WF-056, WF-057, WF-058, WF-085, WF-062, WF-063, WF-064, WF-067, WF-068, WF-069, WF-070, WF-098, WF-072, WF-073, WF-108, WF-109, WF-076, WF-077, WF-078, WF-079, WF-074 | TBD (api-architect) | @J4 | M5 | passing (T5-26, `13d71bb`): M5 steps (dispute hold → investigate → request info → resolve → hold released → +7 d closed; ticket → pending → escalate → resolve → +5 d closed; audit trail; view-as read-only) in `e2e/journeys/m5-j4-admin.spec.ts`; earlier steps in `m1-supply` and `m4-fulfilment` (tagged `@J4`). The M5 gate (T5-30) has not run yet |

### J1: product → inquiry → quote → order → delivery → clearance (spec 08 §A Flow 1)
| # | Actor | Step | Route | WF-ID | Result |
|---|---|---|---|---|---|
| 1 | Buyer | Search "jute shopping bag" | `/search?q=` | WF-113, WF-003 | Results (approved products of active, verified suppliers) |
| 2 | Buyer | Open product | `/p/:slug-:id` | WF-006 (WF-007 mobile) | Product detail |
| 3 | Buyer | View supplier | `/s/:slug-:id` | WF-009 | Supplier profile |
| 4 | Buyer | **Send inquiry** (modal) | `/p/:slug-:id` | WF-006 | INQ `Sent`; supplier notified |
| 5 | Supplier | Reply | `/supplier/inquiries/:id` | WF-045 | INQ `Replied`; buyer notified |
| 6 | Buyer | **Request quotation** | `/buyer/inquiries/:id` | WF-019 | Supplier notified |
| 7 | Supplier | Send quotation | `/supplier/quotations/new` | WF-047 | QT `Submitted`; INQ `Quoted`; buyer notified |
| 8 | Buyer | Compare | `/buyer/quotations` | WF-018 | — |
| 9 | Buyer | **Accept quotation** (confirm) | `/buyer/inquiries/:id` or compare | WF-118, WF-023 | QT `Accepted`; ORD `Pending Supplier Acceptance`; both notified |
| 10 | Supplier | **Accept order**, start processing | `/supplier/orders/:id` | WF-050 | `Accepted` → `Processing` |
| 11 | Supplier | Mark ready, create shipment, mark shipped, add tracking, update status | `/supplier/shipments/:id` | WF-051, WF-052 | `Ready for Shipment` → `Shipped` → `In Transit` |
| 12 | Buyer | Track | `/buyer/shipments/:id` | WF-027 | — |
| 13 | Buyer | **Confirm delivery** | `/buyer/orders/:id` | WF-095, WF-026 | `Delivered`, confirmed; payment `Pending Clearance`; eligible in 3 days |
| 14 | Finance | Clear payment (after clock +3 days) | `/admin/finance` | WF-071 | `Payment Cleared`; all parties notified |
| 15 | System | Close | — | WF-026, WF-053 | `Completed` (B-12 timing); both sides see clearance |

### J2: RFQ → quotes → revision → award → order (spec 08 §A Flow 2)
| # | Actor | Step | Route | WF-ID | Result |
|---|---|---|---|---|---|
| 1 | Buyer | Create RFQ (steps, preview, submit) | `/buyer/rfqs/new` | WF-014, WF-015 | RFQ `Published`, deadline default +30 days; matching suppliers notified |
| 2 | Supplier A, B | Find in RFQ marketplace | `/supplier/rfqs` | WF-046 | — |
| 3 | Supplier A, B | Submit quotations | `/supplier/quotations/new` | WF-047 | QT `Submitted`; RFQ `Quotes Received`; buyer notified |
| 4 | Buyer | Review responses, shortlist | `/buyer/rfqs/:id` | WF-016, WF-017 | RFQ `Shortlisted` |
| 5 | Buyer | Compare 2–4 | `/buyer/rfqs/:id/compare` | WF-018 | — |
| 6 | Buyer | **Request revision** on A | compare | WF-018 | QT-A `Revision Requested`; A notified |
| 7 | Supplier A | Revise (v2 with diff) | `/supplier/quotations/:id` | WF-048, WF-047 | QT-A v2 `Revised`; buyer notified |
| 8 | Buyer | **Accept** A (confirm) | compare | WF-018, WF-118 | QT-A `Accepted`; RFQ `Awarded`; QT-B `Not Selected`; ORD `Pending Supplier Acceptance`; notifications |
| 9 | Buyer | See order: "Order ORD-… created" links to the order (**M4**) | `/buyer/orders/:id` | WF-023, WF-025, WF-026 | Continue J1 step 10. From M4 the link is real: `FF_RELEASE_M4_ORDERS` is in `SHIPPED_RELEASES` on `m4-fulfilment` (M4 CTO D11, ADR-007 §8 amendment), new order notifications link to the order pages (ADR-010 item 8), and `@J2` step 9 follows the link (T4-37). In M3 the run ended at step 8 with the order asserted through the API or database and shown as plain text (M3 CTO D2, ADR-008 §4) |
| 10 | Operations | Monitor | `/admin/rfqs` | WF-067 | Read-only view; flags |

### J3: supplier lifecycle (spec 08 §A Flow 3)
| # | Actor | Step | Route | WF-ID | Result |
|---|---|---|---|---|---|
| 1 | Supplier | Sign up (Supplier), verify email | `/auth/sign-up?type=supplier` | WF-131 (sign-in), WF-031 | User `active` |
| 2 | Supplier | Registration steps: company, legal + bank, factory + team, submit | `/onboarding/supplier` | WF-031, WF-032, WF-033 | Company `pending`; verification case `Submitted` |
| 3 | Supplier | Upload/complete documents | `/supplier/verification` | WF-034 | Documents `Pending Review` |
| 4 | Verification | Review: assign → In Review; request info on one doc | `/admin/verification/:caseId` | WF-085, WF-062, WF-086 | Case `Info Requested`; supplier notified |
| 5 | Supplier | Resubmit | `/supplier/verification` | WF-087 | Case `Resubmitted` |
| 6 | Verification | Approve docs and level | `/admin/verification/:caseId` | WF-062 | Case `Approved`; level Verified; badge; supplier notified |
| 7 | Supplier | Add product, submit | `/supplier/products/new` | WF-040, WF-038 | Product `Pending Review` |
| 8 | Moderator | Approve | `/admin/moderation/:productId` | WF-063, WF-064 | Product `Approved` (live); supplier notified |
| 9 | Supplier | Handle inquiry, quote RFQ | `/supplier/inquiries/:id`, `/supplier/rfqs` | WF-044, WF-045, WF-046, WF-047 | As J1/J2 |
| 10 | Supplier | Accept order, process, ship, add tracking | `/supplier/orders/:id`, `/supplier/shipments/:id` | WF-049, WF-050, WF-051, WF-052 | Order through `In Transit` |
| 11 | Buyer/system | Delivery confirmed; Finance clears | — | WF-095, WF-071 | `Payment Cleared` |
| 12 | Finance | Create settlement, approve, mark Paid (ref) | `/admin/finance/settlements` | WF-071, WF-102 | Settlement `Paid`; payment `Settled`; supplier notified |
| 13 | Supplier | Follow clearance and settlement | `/supplier/finance` | WF-053, WF-054 | Visible in ledger/history |

### J4: admin operations (spec 08 §A Flow 4)
| # | Actor | Step | Route | WF-ID | Result |
|---|---|---|---|---|---|
| 1 | Staff | Sign in + TOTP | `/admin/sign-in` | WF-056, WF-057 | Session (30-min idle) |
| 2 | Super Admin | Dashboard | `/admin` | WF-058 | KPIs/queues from live data |
| 3 | Verification | Review queue, approve one supplier, reject another (reason) | `/admin/verification` | WF-085, WF-062 | Case `Approved` / `Rejected` |
| 4 | Moderator | Approve one product, reject one (reason code) | `/admin/moderation` | WF-063, WF-064 | `Approved` / `Rejected` |
| 5 | Operations | Monitor inquiries/RFQs; escalate stale; flag spam | `/admin/rfqs` | WF-067 | Flags / escalations |
| 6 | Operations | Monitor orders/shipments; hold an order; nudge on delay | `/admin/orders`, `/admin/shipments` | WF-068, WF-069, WF-070, WF-098 | `On Hold`; notes |
| 7 | Disputes | Take dispute: investigate → request info → resolve with decision | `/admin/disputes/:id` | WF-072, WF-073, WF-108, WF-109 | `Resolved`; parties notified; hold released |
| 8 | Support | Sign in, pick ticket, reply, escalate to Ops, resolve with summary | `/support/sign-in`, `/support/tickets/:id` | WF-076, WF-077, WF-078, WF-079 | Ticket `Resolved`; linked case |
| 9 | Super Admin | Review audit trail of the above | `/admin/audit` | WF-074 | Every step has an audit row |

---

## Order (spec 08 §B; fixed, CLAUDE.md)
`Draft → Pending Supplier Acceptance → Accepted → Processing → Ready for Shipment → Shipped → In Transit → Delivered → Payment Cleared → Completed`. Side states are `Cancelled`, `Rejected` and `On Hold`. Disputed is a flag (`has_open_dispute`), not a state.

| From | Event / action | To | Actor / permission | Side effects |
|---|---|---|---|---|
| — | Accept quotation (RFQ or inquiry) | Pending Supplier Acceptance | `buyer.quotations.accept` | Quotation `Accepted`; RFQ `Awarded`, others `Not Selected` (BR-RFQ-08); acceptance deadline = now + 5 d; `fx_rate_to_usd` stored; notify buyer + supplier (order created) |
| — | Request order (D-01, ORD-01): adds a line to the buyer company's Draft for that supplier, creating it if none exists; one order per supplier (BR-ORD-04) | Draft | `buyer.orders.place` | The Draft is the "cart" (M4 CTO D6); visible to the buyer company only; line price = catalog price *(proposed default, BR-ORD-37, B-93)* |
| — | Supplier Convert inquiry to order (lines, currency, incoterm, payment terms prefilled from the latest non-draft quotation) | Draft | `supplier.inquiries.write` (owner, manager, sales) | Inquiry `Converted to Order` (one audit row each); Draft visible to both companies; a second conversion → 409; notify buyer (M4 CTO D7, BR-INQ-07) |
| — | Reorder (from Completed, ORD-13) | Draft | `buyer.orders.place` | Items copied (BR-ORD-19) |
| Draft | Edit | Draft | `buyer.orders.place` | — |
| Draft | Submit (Place order, WF-022; ORD-03) | Pending Supplier Acceptance | `buyer.orders.place` | Payment terms recorded (BR-PAY-10); `acceptance_deadline` = submit + 5 d; `fx_rate_to_usd` stored; notify buyer + supplier (BR-NOT-06) |
| Draft | Delete | (soft-deleted) | `buyer.orders.place` | — |
| Draft | Cancel (reason) | Cancelled | `buyer.orders.place` | — |
| Pending Supplier Acceptance | **Accept order** | Accepted | `supplier.orders.decide` | `accepted_at`; timer cleared; one `Awaiting Payment` tracking record created (M4 CTO D1; see Payment); with FF_RFQ_CLOSE_RULES on the RFQ `Awarded` → `Closed` *(proposed, B-07; M4 CTO D11)*; notify buyer + supplier |
| Pending Supplier Acceptance | Reject (reason) | Rejected | `supplier.orders.decide` | Notify buyer + supplier + Ops |
| Pending Supplier Acceptance | Request changes | Pending Supplier Acceptance | `supplier.orders.update` (owner, manager, sales) | Message to buyer *(semantics proposed, B-10)* |
| Pending Supplier Acceptance | Cancel (reason) | Cancelled | `buyer.orders.place` | Notify supplier |
| Pending Supplier Acceptance | Extend deadline (reason) | Pending Supplier Acceptance | `admin.orders.intervene` | New deadline in the future *(≤ 14 d proposed, B-10)*; a deadline that has already passed → 409, force status is the only rescue (ADR-010 sign-off point 2) |
| Pending Supplier Acceptance | Cancel (reason) | Cancelled | `admin.orders.intervene` | Notify both |
| Pending Supplier Acceptance | Deadline passed (5 d) | Cancelled | `system` | `cancel_reason = auto`; notify both (BR-ORD-05, BR-NOT-15) |
| Accepted | Start processing (optional PI upload) | Processing | `supplier.orders.update` (owner, manager, sales) | — |
| Accepted | Cancel (reason) | Cancelled | `admin.orders.intervene` | Notify both |
| Processing | Update progress / upload documents | Processing | `supplier.orders.update` | Timeline event |
| Processing | **Mark ready for shipment** | Ready for Shipment | `supplier.orders.update` or `supplier.shipments.write` (owner, manager, sales, logistics) | No shipment is created; the supplier then creates it in `Ready` (Shipment, M4 CTO D4) |
| Ready for Shipment | Shipment event Picked Up / At Origin Port / Departed (supplier "Mark shipped" records Picked Up) | Shipped | `supplier.shipments.write`; `admin.shipments.manage` only as a step of Mark delivered (ADR-010 sign-off point 1) | Notify buyer (shipment status; tracking added if given). No document required (B-32); no tracking number → Missing Tracking |
| Shipped | Shipment → In Transit / Arrived / Customs Cleared / Out for Delivery | In Transit | `supplier.shipments.write`, `admin.shipments.manage` (no carrier actor in V1, D-02) | Notify buyer |
| In Transit | Shipment → Delivered (supplier event) | Delivered (unconfirmed) | `supplier.shipments.write` | `delivered_at`; `auto_confirm_due_at` = +7 d; notify buyer, who confirms or (M5) reports a problem |
| Ready for Shipment, Shipped, In Transit | Mark delivered (reason + evidence required, ASHP-05) | Delivered (unconfirmed) | `admin.shipments.manage` | Steps through each intermediate status; as above. Evidence files are staff-only (ADR-010 sign-off point 3). Not a delivery confirmation |
| In Transit, Delivered (unconfirmed) | **Confirm delivery** (condition, photo) | Delivered (confirmed) | `buyer.orders.confirm_delivery` (owner, manager) | From In Transit the shipment also → Delivered (actor `system`); `delivery_confirmed_at`; payment `Awaiting Payment` or `Payment Received` → `Pending Clearance` (M4 CTO D1); `clearance_eligible_at` = +3 d; notify supplier + Finance. Still allowed after the 7-day window if the job has not run (`auto_confirmed = false`, M4 CTO D12); already confirmed → 409 |
| Delivered (unconfirmed) | 7 d elapsed (`auto_confirm_due_at` ≤ now), no open dispute | Delivered (confirmed) | `system` | As confirm delivery, `auto_confirmed = true` (BR-ORD-16, CRON-05) |
| Delivered (confirmed) | **Clear payment** (PAY-05; eligibility predicate below, no open dispute) | Payment Cleared | `admin.finance.clear` | Payment `Cleared` and order `Payment Cleared` in one transaction (lock order → payment, ADR-010); notify buyer + supplier + Finance (BR-NOT-09). The only path into this state: AORD-04 force status keeps refusing `payment_cleared` / `completed` (M5 CTO D4, C5-4) |
| Payment Cleared | System close | Completed | `system` | In the same transaction as the clear while FF_COMPLETE_ON_SETTLEMENT is off (M5 CTO D4); on settlement `Paid` only with it on *(proposed, BR-ORD-20, B-12)* |
| Any non-terminal except Draft | Put on hold (reason) | On Hold | `admin.orders.hold` | Prior status stored; ops flag |
| On Hold | Release (reason) | prior status | `admin.orders.hold` | Always the stored prior status; another target → 409 (ADR-010 item 2) |
| Any | Force status change (reason) | any lifecycle/side state except `Payment Cleared` and `Completed` (M5 CTO D4) | `admin.orders.intervene` | Audit with before/after; parties notified of the new status |
| Any non-terminal | Dispute opened / resolved | (unchanged) | see Dispute | Sets/clears `has_open_dispute` (any dispute in Open / Investigating / Waiting for Information, M5 CTO D7); holds/releases clearance (Payment table); blocks auto-confirm |

Terminal states are `Completed`, `Cancelled` and `Rejected`. A Delivered order shows "Remind buyer" from day 3 (BR-ORD-17).

M4 rulings on this table (CTO decisions of 2 Dec 2026, `docs/reviews/M4/scope.md`; ADR-010 with its CTO sign-off):
- **Actors (D2).** Supplier owner, manager and logistics (`supplier.shipments.write`) record shipment events up to Delivered. Operations (`admin.shipments.manage`) record events and Mark delivered with evidence. The buyer (`buyer.orders.confirm_delivery`) confirms from In Transit or Delivered. No carrier feed exists (D-02). The server checks that the actor is listed on the machine row (ADR-010 item 2).
- **Order follows its shipment (BR-ORD-13, D4).** When a shipment event skips statuses (for example `ready → picked_up`, `departed → delivered`), the order steps through every intermediate lifecycle status in the same transaction, with one audit row and one timeline row per step.
- **Effective deadline (D12).** A Pending Supplier Acceptance order past its `acceptance_deadline` counts as Cancelled before CRON-04 writes it: accept, reject, cancel, extend and hold answer 409 (`effectiveStatus: cancelled`); only force status may still move it.
- **Timeline (D8).** Every status change also writes an `order_events` row in the same transaction as its audit row.
- An Accepted order cancelled by Operations keeps its `Awaiting Payment` record until M5 defines refund records (ADR-010 sign-off point 5).

## Inquiry (spec 08 §C)
`Sent → Awaiting Supplier → Replied → Quoted → Closed`, plus `Converted to RFQ` and `Converted to Order`.

| From | Event / action | To | Actor / permission | Side effects |
|---|---|---|---|---|
| — | Send inquiry | Sent | `buyer.inquiries.write` | Notify supplier |
| Sent | Supplier opens thread | Awaiting Supplier | system on read | *(proposed, B-05)* |
| Sent, Awaiting Supplier | Supplier reply | Replied | `supplier.inquiries.write` | Notify buyer |
| Replied | Buyer message | Awaiting Supplier | `buyer.inquiries.write` | *(proposed, B-05)*; otherwise status unchanged |
| Any open, Converted to RFQ, Converted to Order | Buyer message | (unchanged, except the row above) | `buyer.inquiries.write` | Supplier notified *(proposed, B-78, FF_NOTIFY_INQUIRY_MESSAGES)*; off: no notice, since 08 §L has no buyer-message event |
| Any open | Buyer Request quotation | (unchanged) | `buyer.inquiries.write` | Notify supplier |
| Sent, Awaiting Supplier, Replied | Supplier sends quotation | Quoted | `supplier.quotations.write` | Quotation `Submitted`; notify buyer |
| Any open | Convert to RFQ | Converted to RFQ | `buyer.inquiries.write` | Draft RFQ prefilled |
| Any open | Supplier Convert to order | Converted to Order | `supplier.inquiries.write` | Draft order for buyer |
| Quoted | Order created from its quotation | Converted to Order | system | *(proposed, B-05)* |
| Any open | Close (confirm) | Closed | `buyer.inquiries.write` / `supplier.inquiries.write` | Other party notified *(proposed, B-68)* |
| Any open (held) | Staff Close held inquiry (`close_held`) | Closed | `admin.trade.manage` | *(proposed, B-70, FF_TRADE_HOLD)*; sender told the reason |

"Open" means `Sent`, `Awaiting Supplier`, `Replied` or `Quoted`. Messages (either side, not internal), internal notes, assignment and Request quotation change no status unless a row above says so; they are audited as plain writes (BR-GEN-07, ADR-008 §2). A supplier reply on `Replied` or `Quoted` leaves the status unchanged (ADR-008 §3).

## RFQ (spec 08 §D)
`Draft → Published → Quotes Received → Shortlisted → Awarded → Closed`. Side states are `Expired`, `Cancelled` and `Removed`.

| From | Event / action | To | Actor / permission | Side effects |
|---|---|---|---|---|
| — | Save draft | Draft | `buyer.rfqs.write` | Autosave |
| Draft | Submit | Published | `buyer.rfqs.write` | Deadline default publish + 30 d (J2); notify matching suppliers |
| Draft | Delete | (soft-deleted) | `buyer.rfqs.write` | — |
| Published | First quotation submitted | Quotes Received | system | Notify buyer |
| Quotes Received | Shortlist a quotation | Shortlisted | `buyer.quotations.respond` | — (on `Shortlisted`: unchanged) |
| Shortlisted | Last shortlist removed (un-shortlist) | Quotes Received | `buyer.quotations.respond` | *(proposed, B-74, FF_QUOTATION_REASON_CODES)*; off: shortlist is one-way |
| Published, Quotes Received, Shortlisted | Edit / extend deadline | (unchanged) | `buyer.rfqs.write` | Edit limits *(proposed, B-06)* |
| Quotes Received, Shortlisted | Accept a quotation | Awarded | `buyer.quotations.accept` | Other open quotations `Not Selected`; order `Pending Supplier Acceptance`; notifications |
| Awarded | Close | Closed | `buyer.rfqs.write`; or system when order Accepted *(proposed, B-07)* | — |
| Published, Quotes Received, Shortlisted | Cancel | Cancelled | `buyer.rfqs.write` | Open quotations → `Not Selected` *(proposed, B-07)*; off: they stay open, cannot be accepted and expire on validity; suppliers notified *(proposed, B-68)* |
| Published, Quotes Received, Shortlisted | Close before award | Cancelled | `buyer.rfqs.write` | *(proposed, B-07, FF_RFQ_CLOSE_RULES)*. Off: RFQ-08 on a live RFQ is 409 `invalid_state_transition` and the buyer uses Cancel (ADR-008 §3) |
| Published, Quotes Received, Shortlisted | Deadline passed, no award | Expired | `system` | Buyer and suppliers with a non-draft quotation notified (BR-NOT-15); open quotations → `Not Selected` *(proposed, B-07)* |
| Published, Quotes Received, Shortlisted | Remove (policy, reason) | Removed | `admin.trade.manage` | Buyer notified *(proposed, B-68)*; open quotations → `Not Selected` *(proposed, B-07)* |

Writes treat a live RFQ whose `deadline` has passed as already `Expired` before CRON-03 runs (ADR-008 §6). A held RFQ *(proposed, B-70)* keeps its status.

## Quotation (spec 08 §E; CLAUDE.md)
`Draft → Submitted → (Revision Requested → Revised) → Accepted | Rejected | Not Selected | Expired | Withdrawn`.

| From | Event / action | To | Actor / permission | Side effects |
|---|---|---|---|---|
| — | Create (RFQ_QUOTABLE for RFQ; inquiry party for inquiry) | Draft | `supplier.quotations.write` | Validity default +14 d (J1) |
| Draft | Submit | Submitted | `supplier.quotations.write` | Notify buyer; inquiry → Quoted / RFQ → Quotes Received |
| Draft | Delete | (deleted) | `supplier.quotations.write` | — |
| Submitted, Revised | Request revision (fields + note) | Revision Requested | `buyer.quotations.respond` | Notify supplier |
| Revision Requested | Submit revision (version n+1, diff) | Revised | `supplier.quotations.write` | Notify buyer |
| Submitted, Revised | Accept (confirm) | Accepted | `buyer.quotations.accept` | Order created; RFQ Awarded; notify supplier |
| Submitted, Revision Requested, Revised (RFQ quotes) | Another quotation on same RFQ accepted | Not Selected | system | Notify supplier *(proposed, B-68)*. Inquiry quotations have no siblings (ADR-008 §4) |
| Submitted, Revision Requested, Revised (RFQ quotes) | RFQ Cancelled, Expired or Removed | Not Selected | system | *(proposed, B-07, FF_RFQ_CLOSE_RULES)* |
| Submitted, Revision Requested, Revised | Reject (reason + note) | Rejected | `buyer.quotations.respond` | Notify supplier |
| Submitted, Revised | Withdraw (reason) | Withdrawn | `supplier.quotations.write` | Notify buyer *(proposed, B-68)* |
| Submitted, Revision Requested, Revised | `valid_until` passed | Expired | `system` | Notify both *(proposed, B-68)*. Boundary: valid through the end of the `valid_until` day in UTC, expired from 00:00 UTC the next day; writes treat it as expired before CRON-02 runs *(proposed default, B-77 / BR-QT-13, no flag; ADR-008 §6)* |
| Submitted, Revision Requested, Revised (RFQ quotes) | Supplier suspended | Withdrawn | `system` | Reason "Supplier suspended" (BR-SUP-03) |

## Product moderation (spec 08 §F)
`Draft → Pending Review → Approved (Live) | Rejected | Changes Requested → Archived`. Edits to a live product create a revision.

| From | Event / action | To | Actor / permission | Side effects |
|---|---|---|---|---|
| — | Create / save draft | Draft | `supplier.products.write` | — |
| Draft | Delete | (deleted) | `supplier.products.manage` | Draft only |
| Draft, Rejected, Changes Requested | Submit for review | Pending Review | `supplier.products.write` | Validation (BR-PRD-04…07); rule flags (D-09) |
| Pending Review | Approve | Approved | `admin.moderation.decide` | `published_at`; notify supplier |
| Pending Review | Reject (reason code) | Rejected | `admin.moderation.decide` | Notify supplier |
| Pending Review | Request changes (field comments) | Changes Requested | `admin.moderation.decide` | Notify supplier |
| Approved | Edit → submit revision | Approved (+ revision Pending Review) | `supplier.products.write` | Live version unchanged |
| Revision Pending Review | Approve / Reject / Request changes | revision applied / revision closed | `admin.moderation.decide` | Notify supplier |
| Draft, Approved, Rejected, Changes Requested | Archive | Archived | `supplier.products.manage` | Hidden from public |
| Archived | Unarchive | Draft (or Approved, *proposed B-39*) | `supplier.products.manage` | — |
| Rejected | Appeal with documents | Pending Review ("Appeal submitted") | `supplier.products.write` | *(D-10, FF_MODERATION_APPEALS)* |
| Approved | Supplier suspended | (unchanged, hidden) | system | BR-SUP-01 |

**As built in M1** (`packages/shared/src/status-machines.ts`, machines `product`, `product_revision`, `moderation_appeal`, `flag_hit`, `product_import`, `category`):
- **Unarchive** goes to Draft. Going straight back to Approved (`unarchive_live`) needs `FF_PRODUCT_LIFECYCLE_EXT` (proposed, B-39, off), a product archived from Approved, and a category that is still active.
- **Product revision.** An approved product has at most one open revision: `draft → pending_review → approved | rejected | changes_requested`. Editing a rejected or changes-requested revision reopens it as draft. Approval applies the snapshot to the live product. Editing a revision that is pending review is refused with 409 `revision_pending` unless `FF_PRODUCT_REVISION_REPLACE` is on (B-50, off). There is no supplier withdrawal and no moderator take-down (B-50).
- **Appeal** (`FF_MODERATION_APPEALS`). A rejected product can be appealed (`rejected → pending_review`, appeal `submitted`). A moderator overturns the appeal (approved) or upholds it (rejected). A suspended supplier cannot appeal.
- **Flag hit.** `open → dismissed | actioned` (FLAG-06). Product hits need `admin.moderation.decide`; supplier hits need `admin.verification.review`.
- **CSV import** (`FF_PRODUCT_CSV_IMPORT`). PRD-12 validates synchronously, so an import is created `validated` or `failed`. PRD-14 commits a validated import (`completed`), and its valid rows go to Pending Review (BR-PRD-18).
- **Category.** `active → archived` by archive or merge (`admin.categories.manage`). There is no unarchive in V1 (BR-CAT-07, proposed, strictest reading). Delete needs `FF_CATEGORY_DELETE` (off, B-52).

## Verification case and documents (spec 08 §G)
Case: `Not Started → Submitted → In Review → (Info Requested ↔ Resubmitted) → Approved | Rejected → Escalated (optional)`.

| From | Event / action | To | Actor / permission | Side effects |
|---|---|---|---|---|
| Not Started | Submit for verification (level requested) | Submitted | `supplier.verification.submit` | Legal fields lock; Verification notified |
| Submitted, Resubmitted | Assign / start review | In Review | `admin.verification.review` | `assigned_to` |
| In Review | Request information (template + message) | Info Requested | `admin.verification.review` | Supplier notified |
| Info Requested | Resubmit (new files + note) | Resubmitted | `supplier.verification.submit` / `supplier.verification.documents.write` | Docs → Pending Review |
| In Review | Approve level (all required docs Approved) | Approved | `admin.verification.review` | `verification_level` set; company `active`; badge; notify supplier |
| In Review | Reject (reason) | Rejected | `admin.verification.review` | Notify supplier |
| In Review, Info Requested | Escalate (reason) | Escalated | `admin.verification.review` | Senior/compliance lead assigned |
| Escalated | Decide | Approved / Rejected | `admin.verification.review` | As above |
| Approved | Legal field changed | In Review (affected fields only) | `supplier.company.legal.manage` | Level kept *(proposed, B-21)* |
| Not Started | Legal field changed on a company that is already verified (manual level via ASUP-05, or after a rejected re-review) | In Review | `supplier.company.legal.manage` | Held change stored in `pending_changes`; level kept (BR-VER-08, review M1 R1) |
| In Review, Escalated | Reject a legal-field re-review | Approved | `admin.verification.review` | Held change discarded, level kept *(proposed, FF_VERIFICATION_REREVIEW_RESTORE, B-56)*. With the flag off, the case goes to Rejected and the level is kept (BR-VER-09) |

**As built in M1:**
- **Holding legal edits.** Legal edits are held for review whenever the company was ever verified (level above Unverified or any approved case), not only when the latest case is Approved. Reopening a case for re-review clears the assignee, sets `submitted_at` to now and notifies Verification.
- **Rejected cases.** `Rejected` is final. A new case after Approved or Rejected needs `FF_VERIFICATION_NEW_CASE` (B-49, off).
- **Document replacement.** Documents cannot be replaced while their case is in review (409). A document decision (VCASE-05) carries the upload the reviewer viewed (409 `stale_version` on mismatch).
- **Document renewal.** Renewing an approved document keeps the old one valid until the renewal is decided, but only with `FF_VERIFICATION_DOCUMENT_RENEWAL` (B-57, off). With the flag off, the document goes back to Pending Review.

Documents: `Not Uploaded → Pending Review → Approved | Rejected | Info Requested`, then `Expiring → Expired`.

| From | Event / action | To | Actor | Side effects |
|---|---|---|---|---|
| Not Uploaded, Rejected, Info Requested, Expiring, Expired | Upload / replace | Pending Review | `supplier.verification.documents.write` | — |
| Pending Review | Approve | Approved | `admin.verification.review` | — |
| Pending Review | Reject (reason code) | Rejected | `admin.verification.review` | Supplier notified |
| Pending Review | Request info | Info Requested | `admin.verification.review` | Supplier notified |
| Approved | Expiry within 30 d | Expiring | `system` | Banner + email; Verification notified |
| Approved, Expiring | Expiry passed | Expired | `system` | Supplier notified; downgrade after grace *(proposed, B-21)* |

Invitations (supplier team and staff, M1; machine `invitation`): `pending → accepted | revoked`, and `pending → expired` after 7 days (BR-ACC-06, proposed; a pending invitation past its expiry is reported as expired without a job). Resend renews an expired invitation to pending with a new token. Acceptance is by the invitee (TEAM-06 or TEAM-09). Revoke and resend need `supplier.team.manage` or `admin.staff.manage`.

Supplier account (user status): `Pending Email → Active → Suspended ↔ Active`, and `→ Deactivated`.

| From | Event / action | To | Actor | Side effects |
|---|---|---|---|---|
| Pending Email | Verify email | Active | user | — |
| Active | Suspend (reason) | Suspended | `admin.suppliers.decide` (company) / `admin.users.suspend` (user) | BR-SUP-01…06; sessions revoked for user suspension |
| Suspended | Reactivate (reason) | Active | same | Visibility restored |
| Active, Suspended | Deactivate | Deactivated | `admin.users.suspend` | No sign-in |

## Shipment (spec 08 §H)
`Preparing → Ready → Booked → Picked Up → At Origin Port → Departed → In Transit → Arrived → Customs Cleared → Out for Delivery → Delivered`. Flags are `Delayed`, `Missing Tracking` and `Exception`.

| From | Event / action | To | Actor / permission | Order mapping / side effects |
|---|---|---|---|---|
| — | Create shipment (method, carrier, pickup date); order must be Ready for Shipment; one per order while FF_MULTI_SHIPMENT is off (409 `shipment_exists`, B-87) | Ready | `supplier.shipments.write` | Order stays Ready for Shipment (M4 CTO D4) |
| Preparing | Mark ready | Ready | `supplier.shipments.write` | Not reached in V1: shipments are created in `Ready`; `Preparing` stays in the machine for later use (M4 CTO D4) |
| Ready | Booked | Booked | `supplier.shipments.write` | — |
| Booked, Ready | Picked up (supplier "Mark shipped") | Picked Up | `supplier.shipments.write` | Order → Shipped; notify buyer |
| Picked Up | At origin port / Departed | At Origin Port / Departed | `supplier.shipments.write` | Order stays Shipped |
| Departed | In transit | In Transit | `supplier.shipments.write`, `admin.shipments.manage` | Order → In Transit; notify buyer |
| In Transit | Arrived / Customs cleared / Out for delivery | next status | same | Order stays In Transit |
| Any pre-Delivered | Delivered | Delivered | `supplier.shipments.write`; `admin.shipments.manage` (Mark delivered, evidence required, staff-only); `system` (buyer confirms from In Transit) | Order → Delivered, stepping through intermediate statuses; notify buyer |
| Any | Add/update tracking number, carrier link | (unchanged) | `supplier.shipments.write` | Clears Missing Tracking; notify buyer "tracking added" |
| Any | Report delay (reason + new ETA) | (flag Delayed) | `supplier.shipments.write` | Notify buyer + Ops |
| Any | Set exception (customs hold, lost, damaged) | (flag Exception) | `admin.shipments.manage` | Ops queue *(proposed, B-84)*; incident record *(proposed, B-32)*; ASHP-06/07 answer 404 while both flags are off. The supplier's "Report exception" on WF-052 is Report delay (05 §11) |
| Picked Up or later, no tracking | — | (flag Missing Tracking) | system | Buyer "Remind supplier"; Ops tab |

Every update writes a ShipmentEvent (BR-SHP-07). The event source `carrier` is unused in V1 (D-02); `system` marks the move made by a buyer confirmation (ADR-010).

## Payment and settlement (spec 08 §I; D-24 tracking only)
Order payment: `Awaiting Payment → Payment Received → Pending Clearance → Cleared → Settled`, plus `On Hold`, `Refunded` and `Partially Refunded`.

| From | Event / action | To | Actor / permission | Side effects |
|---|---|---|---|---|
| — | Order accepted | Awaiting Payment | system | One tracking record per order, amount = order total, order currency (M4 CTO D1: the implemented proposed default of B-13, without a flag, like BR-QT-13 / B-77). Instalment rows only with FF_PAYMENT_INSTALMENTS *(proposed, B-13)* |
| Awaiting Payment | Record receipt (reference, date) | Payment Received | `admin.finance.clear` | Audit |
| Awaiting Payment, Payment Received | Delivery confirmed (buyer or auto) | Pending Clearance | system | `clearance_eligible_at` = confirmation + 3 d (BR-PAY-03, M4 CTO D1). From Awaiting Payment only while FF_PAYMENT_INSTALMENTS is off; with it on, full receipt comes first *(proposed, B-13)* |
| On Hold (prior status Payment Received) | Delivery confirmed (buyer or auto) | On Hold (unchanged) | system | Guarded non-status update: the stored prior status becomes Pending Clearance and `clearance_eligible_at` = confirmation + 3 d; audit `payment.hold_from_status_changed`. A later release returns the payment to Pending Clearance, so the order can still complete (T5-28, reviewer R1, `66108bf`) |
| Pending Clearance | Clear (PAY-05; eligible per the predicate below) | Cleared | `admin.finance.clear` | Order → Payment Cleared → Completed in the same transaction (Order table, M5 CTO D4); `cleared_by`; notify buyer + supplier + Finance (BR-NOT-09). Allowed without a recorded receipt; the UI shows "No receipt recorded" (D-24, M5 CTO D2). Not eligible → 409 |
| Payment Received, Pending Clearance | Finance hold (PAY-06, reason required) | On Hold | `admin.finance.clear` | `hold_source = finance`, prior status, reason, holder and time stored (M5 CTO D3) |
| Payment Received, Pending Clearance | Dispute opened on the order | On Hold | `system` | `hold_source = dispute`, prior status stored (M5 CTO D3, BR-PAY-04). An `Awaiting Payment` record keeps its status; the predicate still blocks clearance |
| On Hold (`hold_source = finance`) | Release (PAY-07) | stored prior status | `admin.finance.clear` | Only Finance releases a Finance hold; another target → 409 (as ADR-010 item 2 for orders) |
| On Hold (`hold_source = dispute`) | Last open dispute on the order resolved or closed | stored prior status | `system` | Releases dispute holds only (M5 CTO D3); eligibility is re-read by the predicate |
| Cleared | Included settlement Paid | Settled | system | — |
| Any post-receipt | Record refund from dispute decision (PAY-08) | Refunded / Partially Refunded | `admin.finance.refund_record` | Refused with 409 `invalid_state_transition` (entity settlement) while the payment is in a Scheduled or Processing settlement (T5-28, reviewer R3, `afe768c`). Links dispute; notify parties. What happens to the order and to the remainder afterwards: *(proposed, BR-PAY-12, B-97, FF_REFUND_OUTCOMES)*; off: the record stays as is and is listed in Finance Exceptions with no action (M5 CTO D3) |

**Clearance eligibility (M5 CTO D2; spec 08 §B, BR-PAY-03/04/05)** is a query predicate, not a state and not a job: payment `Pending Clearance`, `clearance_eligible_at ≤ now`, the order has no open dispute, the payment is not on hold. The clearance queue (WF-071) reads it. Automatic clearance (CRON-06) runs only with FF_AUTO_CLEAR *(proposed, BR-PAY-09, B-14)*.

Payment records of orders cancelled after acceptance stay `Awaiting Payment` and appear in Finance Exceptions (C5-1); their closing is *(proposed, BR-PAY-12, B-97)*.

Settlement batch: `Scheduled → Processing → Paid | Failed (→ Retry)`.

| From | Event / action | To | Actor / permission | Side effects |
|---|---|---|---|---|
| — | Create batch (STL-02: one supplier, one currency, selected `Cleared` payments in no other non-failed settlement) | Scheduled | `admin.finance.settle` | gross, fees (0 while FF_PLATFORM_FEE is off, B-17), net; `net_usd_minor` at the current FX-03 rate; the BR-FIN-04 bar sums the included payments at each order's frozen `fx_rate_to_usd`, so an FX-03 change can only add an approval (T5-28, security S1, `a71c817`); counting the supplier's other open batches only with FF_SETTLEMENT_AGGREGATE_THRESHOLD *(proposed, BR-FIN-26, B-103)*; `bank_last4` snapshot; STL- ID (M5 CTO D5). Refused without a bank account on file and excluding payments of disputed orders only with FF_SETTLEMENT_GUARDS *(proposed, BR-FIN-24, B-99)* |
| Scheduled (at or below $50,000) | Approve (STL-04) | Processing | `admin.finance.settle` | Approver recorded (BR-FIN-04) |
| Scheduled (above $50,000, no approval yet) | First approval (STL-04) | Scheduled (unchanged) | `admin.finance.settle` | Guarded non-status update: `first_approved_by_id`, audit `settlement.first_approved` (M5 CTO D5; scope §5 M7) |
| Scheduled (above $50,000, first approval recorded) | Second approval by a different user (STL-04) | Processing | `admin.finance.settle` | `second_approved_by_id`; the same user again → 409 `second_approver_required` (BR-FIN-04/05; strictest reading of B-15: net in USD, distinct users, the creator may give the first approval, Super Admin counts) |
| Processing | Mark paid (STL-05, bank reference required) | Paid | `admin.finance.settle` | Payments → Settled; notify supplier + buyers of the included orders + Finance (BR-FIN-03/06, BR-NOT-09) |
| Processing | Mark failed (STL-06, reason required) | Failed | `admin.finance.settle` | `failed_at`; system alert to Super Admin (BR-NOT-14) |
| Failed | Retry (STL-07) | Processing | `admin.finance.settle` | `retry_count` + 1 |

Reconciliation (STL-08), adjustments and bank-statement import run only with FF_BANK_RECONCILIATION *(proposed, BR-FIN-19, B-18)*. Payout requests are not built (D-03, BR-FIN-17 rejected).

## Dispute (spec 08 §J; 06 §12)
`Open → Investigating → Waiting for Information → Resolved → Closed`.

| From | Event / action | To | Actor / permission | Side effects |
|---|---|---|---|---|
| — | Open (DSP-01 / DSP-02: category BR-DSP-06, description, amount claimed optional, evidence `dispute_evidence`) within the window (BR-DSP-04; extended window *proposed*, BR-DSP-05, B-11) | Open | `buyer.disputes.manage` (owner, manager) / `supplier.disputes.open` (owner, manager) | Order `has_open_dispute`; payment dispute hold (Payment table); auto-confirm blocked; notify buyer + supplier + Disputes (BR-NOT-12). Several open disputes per order are allowed while BR-DSP-05 is off (M5 CTO D7). Outside the window → 409 |
| Open, Investigating, Waiting for Information | Assign owner (ADSP-03) | (unchanged) | `admin.disputes.manage` | Guarded non-status update: owner, `assigned_at`; audit (06 §12 "Assign owner") |
| Open | Start investigation (ADSP-04) | Investigating | `admin.disputes.manage` | `investigation_started_at`; notify parties (updated) |
| Investigating | Request info (ADSP-05, names the buyer or the supplier) | Waiting for Information | `admin.disputes.manage` | `info_requested_from`; notify the named party (06 §12) |
| Waiting for Information | Staff resumes (ADSP-06) | Investigating | `admin.disputes.manage` | Notify parties (updated) |
| Waiting for Information | Party replies | Investigating | `buyer.disputes.manage` / `supplier.disputes.respond` *(proposed, BR-DSP-14, B-31, FF_DISPUTE_PARTY_RESUME; scope §5 M1)* | Off: the reply is stored and Disputes staff resume by hand |
| Investigating, Waiting for Information | Record decision (ADSP-08: decision ∈ BR-DSP-09, notes; refund amount required for full / partial refund and ≤ order total) | Resolved | `admin.disputes.manage` | `decided_by_id`; releases dispute holds when no other dispute on the order is open (M5 CTO D3); refund recorded by Finance (PAY-08, `admin.finance.refund_record`); notify buyer + supplier (in-app + email) and Disputes (in-app) (BR-NOT-12, WF-109) |
| Resolved | 7 d with no appeal (CRON-08) | Closed | `system` | — |
| Resolved | Close (ADSP-09) | Closed | `admin.disputes.manage` | Kept from the machine (scope §5 M3); CRON-08 is the 7-day path |
| Resolved | Appeal within 7 d (DSP-09 / DSP-10) | Investigating | party *(proposed, BR-DSP-14, B-31, FF_DISPUTE_APPEAL; scope §5 M2)* | Notify Disputes |
| Open, Investigating, Waiting for Information | Escalate (ADSP-07, reason) | (unchanged, escalated) | `admin.disputes.manage` | Guarded non-status update: `escalated_at`, `escalated_by_id`, reason; audit `dispute.escalated` (scope §5 M4). Assigning a picked Super Admin and notifying every Super Admin only with FF_ESCALATION_ROUTING *(proposed, BR-DSP-16, B-96)* |
| Any open | Evidence / message / internal note (DSP-05…08, ADSP-11, ADSP-12) | (unchanged) | parties (`buyer.disputes.manage`, `supplier.disputes.respond`), `admin.disputes.manage` | One 3-way thread (buyer, supplier, Tenzen) + staff-only internal notes (BR-DSP-07); notify (updated) except for internal notes (M5 CTO D7). Per-party channels and proposals only with FF_DISPUTE_MEDIATION *(proposed, B-31)* |

Every dispute change also writes a `dispute_events` row in the same transaction as its audit row (M5 CTO D9). "Updated" notices (BR-NOT-12) = status change, info request, non-internal message or evidence (M5 CTO D7). Disputes are opened by the parties only; support escalates to Disputes (BR-DSP-03, BR-TKT-07).

## Support ticket (spec 07; 08 §K)
`Open → Assigned → Pending → Resolved → Closed`, plus `Reopened → Assigned`.

| From | Event / action | To | Actor / permission | Side effects |
|---|---|---|---|---|
| — | Create (customer RTKT-01, channel `web`; or staff on behalf TKT-03, channel Email / Phone / Chat / `internal`) | Open | `support.tickets.own` / `support.tickets.manage` | SLA due times from priority (BR-TKT-02, business-day calendar *proposed* B-30, BR-TKT-13); `internal` channel per BR-TKT-12 (M5 CTO D8) |
| Open | Assign (TKT-06, manual) | Assigned | `support.tickets.manage` | Notify assignee. Automatic routing only with FF_TICKET_AUTO_ROUTING *(proposed, BR-TKT-16, B-30)* |
| Assigned | Waiting on customer/third party (TKT-07) | Pending | `support.tickets.work` | SLA paused |
| Pending | Customer reply / agent resumes | Assigned | `system` (on reply; BR-TKT-13 implemented as proposed, B-30, scope §5 M8) / `support.tickets.work` | SLA resumes |
| Assigned, Pending | Resolve (TKT-07, resolution type + summary required) | Resolved | `support.tickets.work` | BR-TKT-04; notify requester (BR-NOT-13) |
| Resolved | Customer reply | Assigned | system | Notify assignee |
| Resolved | 5 d no reply (CRON-07) | Closed | `system` | — |
| Resolved, Closed (≤ 30 d) | Reopen (TKT-12; requester RTKT) | Assigned | requester (`support.tickets.own`) / `support.tickets.manage` | Notify assignee (BR-TKT-06). A customer *reply* reopening a Closed ticket only with FF_TICKET_CUSTOMER_REOPEN *(proposed, BR-TKT-18, B-64)* |
| Closed (> 30 d) | Reopen request | new linked ticket `Open` | requester / `support.tickets.manage` | `linked_ticket_id` to the original (BR-TKT-06) |
| Open, Assigned, Pending | Escalate to Ops / Finance / Verification / Disputes (TKT-10, reason) | (unchanged) | `support.tickets.work` | Non-status update: a `ticket_escalations` row (linked case, status open) visible to the target role through TKT-15; audit + timeline (BR-TKT-07, M5 CTO D8). In-app notice to the target role only with FF_ESCALATION_ROUTING *(proposed, BR-TKT-19, B-96)* |
| — (escalation open) | Close the linked case (TKT-16, note required) | escalation closed (ticket unchanged) | holder of the target team's permission | Audit + ticket timeline (BR-TKT-07) |
| Open, Assigned, Pending | Merge into another ticket (TKT-11) | Closed (merged) | `support.tickets.manage` | Uses `close` with resolution type `Duplicate` (BR-TKT-04) and `merged_into_id`; messages linked to the target (scope §5 M9) |
| Open, Assigned, Pending | Close (TKT-07) | Closed | `support.tickets.manage` | — |

Replies and internal notes (TKT-09) do not change the status; internal notes are never visible to the requester (BR-TKT-08). Bulk assign / priority / merge / close (TKT-13) apply the single-ticket rows per ticket (BR-TKT-15). Every ticket change also writes a `ticket_events` row in the same transaction as its audit row (M5 CTO D9).

SLA events (at risk at ≤ 25 % time left, breached) are logged on the ticket timeline by CRON-07 (07, BR-TKT-03). With FF_SLA_ESCALATION_RULES on (D-10, on in staging), CRON-07 applies the escalation rules. A `reassign` action notifies the rule's roles and keeps the assignee and status until B-30 decides how a ticket returns to the queue: the machine has no Assigned → Open move (T5-28, reviewer R4, `26338d4`). This is audited as `escalation_rule.applied` with `reassignDeferred`. Merged-ticket messages and merge targets follow the caller's ticket scope (`357645c`). TKT-05 links only records of the ticket's company (`9fed53e`).
