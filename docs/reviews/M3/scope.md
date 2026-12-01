# M3 Quoting: scope (milestone start)

Owner: product-analyst. Written 30 Nov 2026 on `m3-quoting` (from `develop` @ `889e3a2`, M0 + M1 + M2 merged). Sources: `docs/spec/03 §A, §C–E`, `04 §3, §8–10`, `05 §7–9`, `06 §8`, `08 §A–E, §L`, `09`, `12`, `13 Phase 3`; `docs/DECISIONS.md` (D-01…D-28, ADR-001…007); `docs/GOALS.md` M3; wireframes WF-014…019, 044…048, 067; `packages/db/prisma/schema.prisma`; `packages/shared/src/feature-flags.ts`, `schemas/m2.ts`; `apps/web/src/server/notify/registry.ts`; `docs/reviews/M2/*`, `docs/KNOWN_ISSUES.md`, `docs/TASK_TRACKER.md`.

This is a planning input, not a review report. It carries no `BLOCKING=` line, and `merge-milestone.sh` does not read it.

## 1. In-scope screens (12, all `in`, none deferred)
WIREFRAME_INVENTORY has **12** M3 rows, exactly the GOALS set WF-014–019, WF-044–048, WF-067 (Counts line: M3=12). Titles in the wireframe files, the inventory, WIREFRAME_SPEC_MAP and FEATURE_INVENTORY agree, and every row has the same owner milestone (M3) in GOALS, WIREFRAME_INVENTORY, WIREFRAME_SPEC_MAP and FEATURE_INVENTORY. No M3 WF-ID is claimed by another milestone. Cross-milestone references (not conflicts): WF-045 is also served by SINQ-08 "Convert to order" (F-ORD-13, **M4**); WF-019 is also served by INQ-01 (**M2**, CTO D1 of M2); WF-045 uses the drawer WF-121 (M0).

TRACEABILITY had empty link columns for all 12 rows; they are filled on this branch. Status stays `todo`; qa/CTO set it after verification.

| WF-ID | Wireframe title (file) | Route (inventory) | App / roles | Features | API IDs | Notes, missing items |
|---|---|---|---|---|---|---|
| WF-014 | RFQ Create — Step 1: Product & Qty | `/buyer/rfqs/new` (step 1); `/rfq/new` prompts login | buyer: owner, manager | F-RFQ-01 | RFQ-01, RFQ-02, UPL-01/02 (`rfq_attachment`), CAT-01, INQ-08 (prefill from inquiry) | Spec 04 §9 has **4 steps + preview**, the wireframe 2 (§9 D1). `sample_required` field missing in schema (§5 S3) |
| WF-015 | RFQ Create — Step 2: Terms, Incoterm, Attachments | `/buyer/rfqs/new` (step 2) | buyer: owner, manager | F-RFQ-02 | RFQ-02, RFQ-03, UPL-01/02, CATL-05 (invite picker) | "You can edit it until the first quotation arrives" = B-06 (FF_RFQ_LIMITS, off) |
| WF-016 | RFQ Marketplace | `/buyer/rfqs` | buyer: owner, manager, viewer | F-RFQ-03 | RFQ-04, RFQ-10 | Named "RFQ Marketplace" with a public-looking feed of other buyers' RFQs; spec 04 §9 / 03 §C make it the buyer's own list (BR-RFQ-20 rejected, §3) |
| WF-017 | RFQ Detail & Thread | `/buyer/rfqs/:id` | buyer: owner, manager, viewer (actions owner, manager) | F-RFQ-04 | RFQ-02, RFQ-05, RFQ-06, RFQ-08, RFQ-09, BQT-01…06 | "Messages" panel has no spec source (B-71, FF_RFQ_MESSAGES off). "Shortlist up to 3" = B-06 |
| WF-018 | Quotation Comparison | `/buyer/rfqs/:id/compare` | buyer: owner, manager, viewer (actions owner, manager) | F-QT-01; F-MISC-01 (Export, proposed) | RFQ-07, BQT-02…06 | Accept creates the order in **Pending Supplier Acceptance** (D-01, BR-RFQ-08; WF note "Draft order … at checkout" is BR-ORD-28 rejected). Order display: §9 D2 |
| WF-019 | Inquiry / Message Thread | `/buyer/inquiries/:id` (+ list `/buyer/inquiries`) | buyer: owner, manager, viewer (actions owner, manager) | F-INQ-02; F-QT-02 (spec-only `/buyer/quotations`) | INQ-02…10, BQT-01, BQT-02, BQT-04, BQT-06, UPL-01/02 (`inquiry_attachment`); INQ-01 (M2) | "Buy Now" → "Request order" behind FF_RELEASE_M4_ORDERS (D-01, BR-ORD-29). Wireframe calls it "Messages"; spec label is "Inquiries" (04 §8) |
| WF-044 | Inquiries List | `/supplier/inquiries` | supplier: owner, manager, sales, logistics, viewer | F-INQ-03 | SINQ-01 | 24 h indicator BR-INQ-11 needs `first_replied_at` (§5 S5); response rate shown only with FF_SUPPLIER_METRICS (B-23) |
| WF-045 | Inquiry / Message Detail | `/supplier/inquiries/:id` | supplier: view as WF-044; actions owner, manager, sales | F-INQ-04 | SINQ-02…07, SQT-02 (Send quotation), UPL-01/02; SINQ-08 Convert to order is **M4** | Saved replies (wireframe) / quick replies (04 §8) have no content or store (B-73, FF_SAVED_REPLIES off). Internal notes and Assign are spec (05 §7) but not drawn |
| WF-046 | RFQ Opportunities — Supplier Facing List | `/supplier/rfqs` (+ `/:id`, `/saved` spec-only F-RFQ-06) | supplier: owner, manager, sales, logistics, viewer (save / not interested owner, manager, sales) | F-RFQ-05, F-RFQ-06 | SRFQ-01…05 | Matching / Not interested / Saved / "buyer verified" semantics B-72 (FF_RFQ_FEED_RULES off). "Quotation Templates" button = B-08 (off) |
| WF-047 | Quotation Composer / Templates | `/supplier/quotations/new` (+ `/:id`) | supplier: owner, manager, sales | F-QT-03; F-QT-04 (proposed) | SQT-02, SQT-03, SQT-04, SQT-05, SQT-07; SQT-09…12 (templates, FF_QUOTATION_TEMPLATES); UPL-01/02 (`quotation_attachment`) | Freight line + templates = B-08 (off): total = qty × unit price (BR-QT-08) |
| WF-048 | Quotations List & History | `/supplier/quotations` | supplier: owner, manager, sales, finance, viewer (actions owner, manager, sales) | F-QT-05 | SQT-01, SQT-03, SQT-06, SQT-07, SQT-08 | Tabs vs statuses (§9 D5). "View Order" behind FF_RELEASE_M4_ORDERS |
| WF-067 | RFQ / Quotation Monitoring — List & Detail | `/admin/inquiries`, `/admin/rfqs`, `/admin/quotations` | staff: view super_admin, verification, moderator, operations, disputes, support; flag + moderator; manage super_admin, operations | F-ADM-15 | ATRD-01…11; **ATRD-12** clear flag (to add); FLAG-01…06 (M1 rules) | "Escalate" semantics B-75 (FF_TRADE_ESCALATION off). "Suspend Buyer" = link to the posting user in `/admin/users` (AUSR, `admin.users.suspend`), not a new action. Flag on a quotation needs `FlagTarget.quotation` (§5 S6) |

**Spec-only routes in M3 (no WF-ID; built from shared patterns WF-117–128 and spec 10 states, not traced by `trace-check`):** `/buyer/inquiries` (list half of the 04 §8 split view; WF-019 draws both panes), `/buyer/quotations` (F-QT-02, 03 §C), `/supplier/rfqs/:id`, `/supplier/rfqs/saved` (F-RFQ-06, 03 §D), `/supplier/quotations/:id` (03 §D), `/rfq/new` (03 §A, login prompt → `/buyer/rfqs/new`).

**Journeys.** GOALS M3 requires two e2e journeys: (1) inquiry → reply → quotation (a slice of J1, which is due by M5) and (2) **J2** (`@J2`, due by M3, checked by `trace-check M3`). WORKFLOWS J2 step 9 ("See order `/buyer/orders/:id`, WF-023/025") points at M4 screens; see §9 D2.

## 2. Features (FEATURE_INVENTORY)
M3 now has **20** feature rows: **16 in, 4 proposed** (was 18: 16 in, 2 proposed). The inventory total becomes **209**.

| F-ID | Feature | WF | Source | Scope / flag |
|---|---|---|---|---|
| F-RFQ-01 | RFQ create step 1 (product, specs, attachments, quantity, target price, draft) | WF-014 | 04 §9 | in |
| F-RFQ-02 | RFQ create step 2 (delivery, incoterm, payment, deadline, visibility, preview, submit) | WF-015 | 04 §9, D-25 J2 | in |
| F-RFQ-03 | Buyer RFQ list (tabs Draft/Open/Quoting/Awarded/Closed/Expired) | WF-016 | 04 §9 | in |
| F-RFQ-04 | Buyer RFQ detail (timeline, responses, shortlist, revise, reject, accept, edit/extend, close) | WF-017 | 04 §9 | in |
| F-RFQ-05 | Supplier RFQ marketplace (matching/all, filters, detail, save, not interested, verified-to-quote lock) | WF-046 | 05 §8 | in; semantics flag FF_RFQ_FEED_RULES (B-72) |
| F-RFQ-06 | Saved RFQs `/supplier/rfqs/saved` | spec-only | 03 §D | in |
| F-RFQ-07 | RFQ expiry job (CRON-03) | — | 08 §D, D-25 J2 | in |
| **F-RFQ-08** (new) | Messages between buyer and a quoting supplier on an RFQ quotation | WF-017 | WF only (B-71) | proposed, FF_RFQ_MESSAGES |
| F-QT-01 | Quotation comparison (2–4; accept, request changes, reject) | WF-018 | 04 §10 | in; reason codes FF_QUOTATION_REASON_CODES (B-74) |
| F-QT-02 | Buyer all received quotations `/buyer/quotations` | spec-only | 03 §C, 08 §A Flow 1 step 8 | in |
| F-QT-03 | Quotation composer (from RFQ / inquiry; auto total; validity 14 d) | WF-047 | 05 §9, D-25 J1 | in |
| F-QT-04 | Quotation templates, freight line | WF-047 | WF only (B-08) | proposed, FF_QUOTATION_TEMPLATES |
| F-QT-05 | Quotations list & history (tabs, versions, revise, withdraw) | WF-048 | 05 §9 | in |
| F-QT-06 | Quotation validity expiry job (CRON-02) | — | 08 §E, D-25 J1 | in |
| F-INQ-02 | Buyer inquiries list + thread | WF-019 | 04 §8 | in |
| F-INQ-03 | Supplier inquiries list (response-time indicator) | WF-044 | 05 §7 | in |
| F-INQ-04 | Supplier inquiry detail (reply, send quotation, internal notes, assign, close; saved replies) | WF-045, WF-121 | 05 §7, 04 §8 | in; saved replies FF_SAVED_REPLIES (B-73) |
| F-ADM-15 | Inquiry / RFQ / quotation monitoring | WF-067 | 06 §8 | in; Escalate FF_TRADE_ESCALATION (B-75) |
| **F-ADM-37** (new) | Hold for review on trade content (inquiry, RFQ, message rules) with staff release / close | WF-067, WF-090 | BR-PRD-12, D-09; outcome undefined (B-70, review M2 R-4) | proposed, FF_TRADE_HOLD |
| F-MISC-01 | Extra CSV exports (comparison export in M3) | WF-018 | WF only (B-38) | proposed, FF_EXTRA_EXPORTS |

M2 features whose M3 entry points flip on with `FF_RELEASE_M3_QUOTING` (no new rows): F-SHELL-01 (header Post RFQ), F-SHELL-02 (bottom nav RFQs), F-DISC-01 (RFQ band), F-DISC-02, F-DISC-03/04 (filtered-empty Post RFQ), F-DISC-06/07 (Request quote), F-DISC-09 (Request Custom RFQ), F-DISC-12 (Post RFQ). F-INQ-01 (M2) success state must now link to `/buyer/inquiries/:id` (it links to the supplier profile "until WF-019 ships", T2-19).

## 3. API IDs (API_INVENTORY + `docs/api/openapi.yaml`)
**Contract status.** API_INVENTORY has **62** M3 rows, all scope `in`, all `todo`, and every one exists in OpenAPI by `x-api-id`: **60 outlines** and **2 full** (CRON-02, CRON-03). Detailing the 60 outlines to `x-detail: full` is the api-architect's first M3 task (contract first).

| Domain | IDs | Count |
|---|---|---|
| Buyer inquiries | INQ-02…10 | 9 |
| Supplier inquiries | SINQ-01…07 | 7 |
| Buyer RFQs | RFQ-01…10 | 10 |
| Supplier RFQ marketplace | SRFQ-01…05 | 5 |
| Buyer quotations | BQT-01…06 | 6 |
| Supplier quotations + templates | SQT-01…08, SQT-09…12 | 12 |
| Trade monitoring | ATRD-01…11 | 11 |
| Cron | CRON-02 `quotations-expire`, CRON-03 `rfqs-expire` | 2 |

**Already delivered and reused (done):**
- **INQ-01** send inquiry (moved M3 → M2 by M2 CTO D1): creates the inquiry `Sent`, first message, BR-NOT-01 notification, D-09 flag rules with target `inquiry` (M2 D11 b), 409 `self_action` (M2 D11 d). Its `x-wf-ids` already include WF-019.
- UPL-01/02 (purposes `rfq_attachment`, `inquiry_attachment`, `quotation_attachment` already registered in `packages/shared/src/uploads.ts`), UPL-05 (private read), NTF-01…04 (bell panel), NPREF-01/02 (event keys `inquiry.received`, `inquiry.replied`, `rfq.matching`, `quotation.received`, `quotation.decision`, `order.status` already exist), CFG-01 (release switches), CAT-01 (category picker), CATL-05 (invite-supplier picker), FX-01, FLAG-01…06 (D-09 rules), AUSR-03 (suspend user, linked from WF-067).
- UPL-05 change (no new ID): a buyer must read the `quotation_attachment` files of quotations addressed to its company, and a supplier the `rfq_attachment` files of RFQs that pass RFQ_VISIBLE. Today company membership is the read rule (security M1 L-3); M3 adds purpose-based cross-company reads.

**Missing, to add (api-architect; §9 D6):**
| ID | Operation | Scope | Source |
|---|---|---|---|
| ATRD-12 | `POST /api/v1/admin/trade/{entityType}/{entityId}/flags/{flagId}/clear` | in | `admin.trade.flag` "Flag / clear flag" (spec 12 Moderator E, 06 §8), WF-067 "Clear Flag" |
| BQT-07 | `DELETE /api/v1/buyer/quotations/{quotationId}/shortlist` (un-shortlist) | proposed, FF_QUOTATION_REASON_CODES | B-74 |
| SRFQ-06 | `DELETE /api/v1/supplier/rfqs/{rfqId}/not-interested` (undo) | proposed, FF_RFQ_FEED_RULES | B-72 |
| ATRD-13 / ATRD-14 | `POST /api/v1/admin/trade/{entityType}/{entityId}/release` / `…/close-held` | proposed, FF_TRADE_HOLD | B-70 |
| SINQ-09…12 | saved replies list / create / update / delete | proposed, FF_SAVED_REPLIES | B-73 |
| BQT-08 / BQT-09, SQT-13 / SQT-14 | quotation messages list / post (buyer, supplier) | proposed, FF_RFQ_MESSAGES | B-71 |

With these, M3 has **75** operations (63 in, 12 proposed).

**Inventory fixes (spec 12 keys win, as in M2 §1):**
| API | Inventory today | Should be |
|---|---|---|
| SQT-09…12 (templates) | scope `in` | `proposed`, `x-feature-flag: FF_QUOTATION_TEMPLATES` (B-08, BR-QT-11, F-QT-04 proposed) |
| ATRD-08 escalate | scope `in` | `proposed`, FF_TRADE_ESCALATION (B-75); Assign, notes, flag, remove stay `in` |
| SRFQ-03/04 save RFQ | supplier owner, manager, sales, **logistics, viewer** | `supplier.rfqs.write` = owner, manager, sales (spec 12 "Inquiries & RFQs": Logistics V, Viewer V) |
| ATRD-10 notes | super_admin, operations, **moderator** | `admin.trade.manage` = super_admin, operations (spec 12 Moderator "E (flag)" only) |
| INQ-06, SINQ-05 (read receipts), SRFQ-03/04/05 | Audit `no` | `yes` until the founder rules on B-76 (BR-GEN-07 approved; same handling as B-47 and B-65) |
| RFQ-03, BQT-06 | "caller email verified" | Consistent with approved BR-AUTH-09: sign-in already requires a verified email (`requireEmailVerification`), so this is not proposed BR-AUTH-10 being enforced. Keep as a defensive check |

**Contract details to write:** SINQ-04 `internal: true` creates an internal note (Message `is_internal`, BR-INQ-09) and INQ-04 never returns one; SRFQ-01 `view=matching|all`, `saved=true` (F-RFQ-06), the 05 §8 filters and the per-supplier response status; SRFQ-02 buyer summary without contact (BR-RFQ-13); RFQ-01/02 `invitedSupplierIds` (BR-RFQ-03); ATRD-01/03/05 filters status, category, country, age, flagged and the signals `unanswered_48h` (BR-INQ-12) and `zero_quotes_72h` (BR-RFQ-14); BQT-06 returns the quotation, RFQ and created order (`ORD-…`, `pending_supplier_acceptance`); SQT-07 creates version n+1 and returns the diff; every state change returns 409 `invalid_state_transition` outside WORKFLOWS (BR-GEN-01).

**Release switches (M2 CTO D2/D3, ADR-007 §8).**
- `FF_RELEASE_M3_QUOTING`: M3 ships its targets, so the M3 PR **flips the code default to on** in `packages/shared/src/feature-flags.ts` (database overrides stay ignored for the `release` kind) and re-runs the M2 e2e suite with the switch on. Entry points that appear: header "Post RFQ" (→ `/rfq/new`), WF-001 RFQ band, WF-002 "Post RFQ in …", WF-003/004 filtered-empty "Post RFQ", WF-006/007 "Request quote", WF-009 "Request Custom RFQ", WF-012 "Post RFQ", buyer sidebar Inquiries / RFQs / Quotations, bottom-nav RFQs, avatar-menu RFQs, footer "Post an RFQ". M2 e2e tests that assert these are hidden must be updated to assert the new behaviour (not deleted). "Request quote" keeps the M2 D3 behaviour (opens the inquiry modal; FF_PDP_REQUEST_QUOTE off, B-04). "Request Custom RFQ" opens `/buyer/rfqs/new` with that supplier pre-selected under "Invite specific suppliers" (approved option, BR-RFQ-03); the buyer can change it.
- `FF_RELEASE_M4_ORDERS` **stays off**. M3 must keep behind it every link to an order page: RFQ detail and compare "Order ORD-… created", WF-019 "Request order" (was "Buy Now"), WF-048 "View Order", WF-045 "Convert to order" (SINQ-08, M4), and order links in notifications (§9 D2).
- Both switches are removed after M4 (ADR-007 §8).

## 4. Business rules for M3
**Approved (enforce):**
- General: BR-GEN-01 (spec 08 names, 409 outside WORKFLOWS), 02 (INQ-/RFQ-/QT-/ORD- IDs), 03/04 (minor units, USD/BDT, `fx_rate_to_usd` on the order), 05, 06 (**audit row on every RFQ, quotation and order state change**, same transaction), 07, 09, 10, 11, 12 (versioned edits), 13 (RFQ and quotation drafts autosave), 14 (confirm dialogs: accept, reject, withdraw, close, cancel, remove), 15, 19
- Inquiry: BR-INQ-01…12, 14, 15
- RFQ: BR-RFQ-01…10, 13…17
- Quotation: BR-QT-01…10
- Order (creation only): BR-ORD-01, BR-ORD-03 (accepted quotation → `Pending Supplier Acceptance`, payment terms recorded, no capture), BR-ORD-04 (one supplier)
- Supplier / verification: **BR-VER-13** (view RFQs unverified, quote only ≥ Verified; exporters-only ≥ Verified Exporter), BR-VER-14 (badges in comparison and responses), **BR-SUP-03** (suspension withdraws open RFQ quotations, deferred from M1, §8 C7), BR-SUP-01 (suspended supplier hidden)
- Files: BR-FILE-01, 02, 03 (inquiry attachments PDF/JPG/XLSX ≤ 20 MB), 05, 06
- Notifications: BR-NOT-01 (done M2), **02, 03, 04, 05, 06** (order created → buyer and supplier), **15** (RFQ-expiry notices to both parties), 16, 17, 18 (staging sandbox)
- Flags: BR-PRD-12 (D-09 rules flag or hold; hold is limited for trade content, §9 D3)
- Auth: BR-AUTH-09 (verified email before sign-in), BR-AUTH-16 (guest Post RFQ resumes after sign-in, BR-RFQ-17)
- Masking: none for commercial values (BR-FIN-12 proposed, implemented as proposed without flag per B-28: quotation values are visible to everyone who may view the quotation)

**Proposed rules M3 depends on (flag off unless stated; off-behaviour uses approved rules only):**
| BR-ID | Rule | Flag | Blocker |
|---|---|---|---|
| BR-INQ-13 | `Sent` → `Awaiting Supplier` on supplier open; buyer follow-up → `Awaiting Supplier`; order from quotation → `Converted to Order` | FF_INQUIRY_STATUS_AUTOMATION | B-05 |
| BR-INQ-16 | PDP "Request quotation" marks the inquiry as a quote request | FF_PDP_REQUEST_QUOTE | B-04 |
| BR-RFQ-11 | Edits only while 0 quotations; shortlist ≤ 3; one open quotation per supplier per RFQ | FF_RFQ_LIMITS | B-06 |
| BR-RFQ-12 | Close before award = Cancelled; Awarded → Closed when the order is Accepted; open quotes on Cancelled/Expired/Removed → Not Selected | FF_RFQ_CLOSE_RULES | B-07 |
| BR-QT-11 | Templates and freight line | FF_QUOTATION_TEMPLATES | B-08 |
| BR-PRD-17 | Unverified suppliers may quote on inquiries (off: inquiry quotations need ≥ Verified) | FF_UNVERIFIED_SUPPLIER_LISTING | B-09 |
| BR-ADM-08 | Supplier response rate / on-time metrics (comparison rows, WF-044 badge) | FF_SUPPLIER_METRICS | B-23 |
| BR-ORD-26 | Supplier ratings (WF-018 "Rating", "Best rated") | FF_SUPPLIER_REVIEWS | B-23 |
| BR-AUTH-10 | RFQ and orders need a verified email (moot while BR-AUTH-09 blocks unverified sign-in) | FF_AUTH_POLICY | B-24 |
| BR-SUP-06 | Suspended supplier members (off: read-only except active orders/shipments, so no replies or quotations) | FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS | B-25 |
| BR-FIN-12 | Masking applies to finance records only; quotation values visible | — (implemented as proposed) | B-28 |
| BR-NOT-19 | Extra events (RFQ deadline reminder …) | FF_NOTIFY_EXTRA | B-36 |
| BR-CAT-06 | Hidden category not selectable for new RFQs | FF_CATEGORY_HIDDEN_RULES | B-52 |
| F-MISC-01 / B-38 | Comparison CSV export (WF-018 "Export Comparison") | FF_EXTRA_EXPORTS | B-38 |
| BR-ORD-31 | Order automation values editable (acceptance deadline stays 5 d) | FF_EDITABLE_ORDER_RULES | B-16 |
| BR-GEN-23 | Audit exemption for per-user discovery state (M3 analogue: BR-GEN-24) | — (rows written) | B-65 |
| **BR-NOT-20** (new) | Trade side-effect notices not in 08 §L: quotation Not Selected / Withdrawn / Expired, inquiry Closed, RFQ Cancelled / Removed | **FF_NOTIFY_TRADE_EVENTS** | **B-68** |
| **BR-ORD-32** (new) | Order created on accept: ship-to snapshot from the buyer's default ship-to address (else RFQ destination) | **FF_ACCEPT_SHIP_TO** | **B-69** |
| **BR-ADM-16** (new) | Hold for review on inquiries, RFQs and messages: held content not delivered until staff Release or Close | **FF_TRADE_HOLD** | **B-70** |
| **BR-RFQ-18** (new) | Buyer ↔ supplier messages on a submitted RFQ quotation | **FF_RFQ_MESSAGES** | **B-71** |
| **BR-RFQ-19** (new) | RFQ feed: Matching includes ancestor categories; Not interested per supplier company with undo; saved RFQs per user; "buyer verified" = email verified | **FF_RFQ_FEED_RULES** | **B-72** |
| **BR-INQ-17** (new) | Supplier saved replies per company; buyer quick replies | **FF_SAVED_REPLIES** | **B-73** |
| **BR-QT-12** (new) | Reject reason list, revision field list, un-shortlist | **FF_QUOTATION_REASON_CODES** | **B-74** |
| **BR-ADM-15** (new) | Escalate a trade case: marks it escalated and notifies Super Admin | **FF_TRADE_ESCALATION** | **B-75** |
| **BR-GEN-24** (new) | No audit row for read receipts (INQ-06, SINQ-05) and supplier RFQ save / not-interested | — (approved BR-GEN-07 is the default: rows are written) | **B-76** |
| **BR-QT-13** (new, ADR-008) | Quotation validity date inclusive in UTC; writes treat an overdue quotation as expired before CRON-02 | — (implemented as proposed, no flag) | **B-77** |
| **BR-NOT-21** (new, T3-01) | Buyer follow-up message on an inquiry (INQ-05) → supplier members, `inquiry.received` | **FF_NOTIFY_INQUIRY_MESSAGES** | **B-78** |

**Rejected (do not build):**
- **BR-RFQ-20** (new): a public RFQ board listing other buyers' RFQs (WF-016 "Open buying requests from verified buyers … Suppliers quote here", marketplace nav "RFQ Marketplace"). 03 §C / 04 §9 make WF-016 the buyer's own list; 05 §8 and approved BR-RFQ-03 show RFQs only to eligible suppliers.
- Existing: BR-ORD-28 (award creates a Draft order confirmed at checkout, WF-018 note), BR-ORD-29 (Buy Now, WF-019).

**New flags** to register in `packages/shared/src/feature-flags.ts` `PROPOSED_FLAGS` and seed `FEATURE_FLAGS` (default off): FF_NOTIFY_TRADE_EVENTS, FF_ACCEPT_SHIP_TO, FF_TRADE_HOLD, FF_RFQ_MESSAGES, FF_RFQ_FEED_RULES, FF_SAVED_REPLIES, FF_QUOTATION_REASON_CODES, FF_TRADE_ESCALATION. Already registered and used in M3: FF_INQUIRY_STATUS_AUTOMATION, FF_RFQ_LIMITS, FF_RFQ_CLOSE_RULES, FF_QUOTATION_TEMPLATES, FF_PDP_REQUEST_QUOTE, FF_EXTRA_EXPORTS, FF_NOTIFY_EXTRA, FF_UNVERIFIED_SUPPLIER_LISTING, FF_SUPPLIER_METRICS, FF_SUPPLIER_REVIEWS, FF_SUSPENDED_SUPPLIER_LIMITED_ACCESS, FF_CATEGORY_HIDDEN_RULES.

**Whole-workflow blockers: none.** Both GOALS journeys run on approved rules with every proposed flag off: inquiry `Sent` → supplier reply `Replied` (BR-INQ-03) → quotation `Submitted`, inquiry `Quoted` (BR-INQ-04); RFQ `Published` (BR-RFQ-02) → two quotations, `Quotes Received` (BR-RFQ-06) → shortlist `Shortlisted` (BR-RFQ-07) → revision `Revision Requested` → `Revised` (BR-QT-05) → accept: quotation `Accepted`, RFQ `Awarded`, others `Not Selected`, order `Pending Supplier Acceptance` (BR-RFQ-08, BR-ORD-03), notifications BR-NOT-04/05/06. With FF_ACCEPT_SHIP_TO off the order's `ship_to` is empty (shown "To be agreed with the supplier"); nothing in M3 needs it.

## 5. Entities and migrations
**Already in the schema (from `20261129010000_v1_schema` and later):** `inquiries` (status enum incl. `converted_rfq`, `converted_order`; `quote_requested`, `share_business_card`, `assigned_to_id`, `last_message_at`, soft delete), `messages` (polymorphic thread, `is_internal`, `read_at`, attachments), `rfqs` (all 04 §9 fields except below; `visibility`, `deadline`, `quote_count`, `removed_reason`, `awarded_quotation_id`), `rfq_invites`, `quotations` (`version` = revision number, `parent_quotation_id`, `shortlisted`, `freight_minor`, `valid_until`, `revision_request_note`, `withdrawn_at`, `decided_at`), `orders` + `order_items` (`quotation_id`, `acceptance_deadline`, `ship_to` json, `fx_rate_to_usd`, totals CHECK), `saved_items` (`item_type = rfq`), `flag_rules` / `flag_hits` (targets `rfq`, `inquiry`, `message`), `internal_notes`, `notifications`, `notification_preferences`, `audit_logs`, `idempotency_keys`, `file_objects`, `addresses`, `fx_rates`, ID counters for INQ/RFQ/QT/ORD. Seed has 6 inquiries, 14 messages, RFQ-8821 with QT-1040…1046, six accepted quotations behind seeded orders, ORD-24002 in Pending Supplier Acceptance.

**Missing (database-engineer, one M3 migration):**
| # | Gap | Source | Notes |
|---|---|---|---|
| S1 | `quotation_templates` (supplier, name, terms json, `updated_at`) | SQT-09…12, B-08 | only used with FF_QUOTATION_TEMPLATES; table may ship empty |
| S2 | RFQ "Not interested" store: `rfq_dismissals (rfq_id, supplier_id, user_id, created_at)` unique per (rfq, supplier) | SRFQ-05, 05 §8, B-72 | API_INVENTORY names entity `RFQ`; there is no column for it |
| S3 | `rfqs.sample_required boolean`, `rfqs.version` (ADR-005, RFQ-02 edits), `rfqs.cancel_reason`, `rfqs.source_inquiry_id` (Convert to RFQ, BR-INQ-06) | 04 §9 step 1, ADR-005, BR-RFQ-09, BR-INQ-06 | |
| S4 | `quotations.reject_reason`, `reject_note`, `withdraw_reason`, `revision_request_fields text[]`, `decided_by_id`; a concurrency column for draft edits (SQT-04) distinct from `version` (revision number, DATABASE_SCHEMA note) | 04 §10, 05 §9, BR-QT-04/05/06, ADR-005 | |
| S5 | `inquiries.first_replied_at`, `closed_at`, `closed_by_id` | BR-INQ-08, 11, 12 (48 h signal) | `held_at` / `hold_flag_hit_id` only with FF_TRADE_HOLD (B-70) |
| S6 | `FlagTarget` + `quotation`; manual trade flags in `flag_hits` (`rule_id` null, `reason_code` spam / off_platform_payment / abusive, `created_by_id`) plus `assigned_to_id`, `escalated_at`, `escalated_by_id` | 06 §8, ATRD-07…09, ATRD-12 | API_INVENTORY's "TradeFlag" entity does not exist; map it to `flag_hits` or add a `trade_flags` table (database-engineer's choice, recorded in DATABASE_SCHEMA) |
| S7 | `internal_notes` polymorphic target for staff notes on inquiry / RFQ / quotation (today `supplier_id NOT NULL`) | ATRD-10 | supplier-team inquiry notes stay `messages.is_internal` |
| S8 | `saved_replies (supplier_id, body, created_by_id)` | B-73 | only with FF_SAVED_REPLIES |
| S9 | `ThreadType` + `quotation` | B-71 | only with FF_RFQ_MESSAGES |

No change needed for: order creation (all fields exist), RFQ invites, quotation versions, saved RFQs (`saved_items`), attachments, notification event keys.

**Seed (spec 11, fictional, D-20):** at least two verified suppliers whose main categories match a seeded buyer's RFQ category (J2 needs two quoting suppliers), one Verified-Exporter-only RFQ, one invited RFQ, one Draft and one Expired RFQ, inquiries in every status with unread messages on both sides, a quotation in each status (Draft, Submitted, Revision Requested, Revised v2, Accepted, Rejected, Not Selected, Expired, Withdrawn), one inquiry unanswered for > 48 h and one RFQ with 0 quotes after 72 h (monitoring signals), one open trade flag. Use spec 11 IDs (RFQ-8821, QT-1040…, INQ-…) and keep the DATABASE_SCHEMA deviations note.

## 6. Roles and permissions (ROLES_AND_PERMISSIONS, spec 12)
| Key | Holders | Ownership | M3 APIs |
|---|---|---|---|
| `buyer.inquiries.view` | buyer owner, manager, viewer | OWN_BUYER | INQ-02, 03, 04, 06 |
| `buyer.inquiries.write` | buyer owner, manager | OWN_BUYER | INQ-05, 07, 08, 09, 10 (INQ-01 M2) |
| `buyer.rfqs.view` / `.write` | view: owner, manager, viewer; write: owner, manager | OWN_BUYER | RFQ-04…07 / RFQ-01, 02, 03, 08, 09, 10 |
| `buyer.quotations.view` | owner, manager, viewer (never Draft quotations) | OWN_BUYER | BQT-01, 02 |
| `buyer.quotations.respond` | owner, manager | OWN_BUYER | BQT-03, 04, 05 (+ BQT-07) |
| `buyer.quotations.accept` | owner, manager | OWN_BUYER | BQT-06 |
| `supplier.inquiries.view` / `.write` | view: owner, manager, sales, logistics, viewer; write: owner, manager, sales (Finance none) | OWN_SUPPLIER; assignee same company | SINQ-01, 02, 03, 05 / SINQ-04, 06, 07 |
| `supplier.rfqs.view` / `.write` | view: owner, manager, sales, logistics, viewer; write: owner, manager, sales | RFQ_VISIBLE | SRFQ-01, 02 / SRFQ-03, 04, 05 (inventory fix §3) |
| `supplier.quotations.view` / `.write` | view: owner, manager, sales, finance, viewer; write: owner, manager, sales | OWN_SUPPLIER; RFQ quotes RFQ_QUOTABLE (≥ Verified, BR-VER-13) | SQT-01, 03 / SQT-02, 04…08 (+ 09…12 flagged) |
| `admin.trade.view` | super_admin, verification, moderator, operations, disputes, support (Finance none) | STAFF_GLOBAL | ATRD-01…06 |
| `admin.trade.flag` | super_admin, moderator, operations | STAFF_GLOBAL | ATRD-07, ATRD-12 |
| `admin.trade.manage` | super_admin, operations | STAFF_GLOBAL | ATRD-08 (flagged), 09, 10 (inventory fix §3), 11 |

Cross-cutting: suspended supplier companies are read-only for inquiries, RFQs and quotations (ROLES "Suspended supplier company", B-25 off-behaviour); impersonation is read-only (403 `impersonation_read_only` on every M3 write); staff calls need 2FA within 30 min idle; failed ownership answers 404. Permission tests must cover each role × every M3 endpoint plus cross-tenant 404s (buyer A on buyer B's RFQ, supplier on an RFQ that fails RFQ_VISIBLE, unverified supplier quoting, exporters-only RFQ for a Verified supplier, viewer accept → 403).

## 7. Notifications and email (KICKOFF_REPORT G-10: M3)
G-10: email templates and copy are generated from 08 §L wording; staging sends all mail to the sandbox (BR-NOT-18). In-app + email per the BR-NOT-17 matrix; deep links per BR-GEN-15. Templates to add to `apps/web/src/server/notify/registry.ts` (event keys already exist in `NOTIFICATION_EVENT_KEYS`):

| Trigger | Recipients | Event key | Rule |
|---|---|---|---|
| Supplier reply on an inquiry | buyer members with `buyer.inquiries.view` | `inquiry.replied` | BR-NOT-02 |
| Buyer "Request quotation" in the thread | supplier members with `supplier.inquiries.view` | `inquiry.received` | BR-INQ-05 |
| RFQ published | matching / eligible / invited supplier members | `rfq.matching` | BR-NOT-03, BR-RFQ-02 |
| Quotation submitted / revised | buyer members | `quotation.received` | BR-NOT-04 |
| Revision requested / accepted / rejected | quoting supplier members | `quotation.decision` | BR-NOT-05 |
| Order created on accept | buyer and supplier members | `order.status` | BR-NOT-06 (link: §9 D2) |
| RFQ expired (CRON-03) | buyer and quoting suppliers | `quotation.decision` / `rfq.matching` | BR-NOT-15 |
| Not Selected, Withdrawn, quotation Expired, inquiry Closed, RFQ Cancelled / Removed | other party | as above | **BR-NOT-20 proposed (B-68), FF_NOTIFY_TRADE_EVENTS off** |
| Escalation | Super Admin | `system.alert` | BR-ADM-15 proposed (B-75) |

The existing `inquiry.received` template comment says the supplier route is "WF-016"; it is WF-045 (`/supplier/inquiries/:id`). M3 must serve that route by public ID (`INQ-…`), which M2 notifications already link to.

## 8. Carry-overs into M3
| # | Item | Source | What M3 must do |
|---|---|---|---|
| C1 | **T3-PERF-S4** image renditions (320/640/1200 WebP + `srcset`/`sizes`) | performance M2 S4, KNOWN_ISSUES Perf S4, TASK_TRACKER T3-PERF-S4 (only T3-* row) | Build in M3 (backend + frontend). M3 adds no new public image surface, so it is independent of the quoting work |
| C2 | Perf S1 shared client chunk (~362 KB gzip, no CI bundle budget) | performance M2 S1 (open, partial) | RFQ create and the composer add client islands: import shared schemas by subpath, lazy-load heavy dialogs, add the bundle budget to CI |
| C3 | Perf S7 / S5 `statement_timeout` on Neon's pooled URL | KNOWN_ISSUES Perf S5, S7 | CRON-02/03 batches must stay bounded or use `SET LOCAL` per transaction; S7 fix remains "before production" |
| C4 | Perf N5 `Vary` headers on UPL-09 (the brief's "SEO N5" is the **performance** report's N5; seo.md has no N5) | KNOWN_ISSUES Perf N5 | No M3 action; stays a nit |
| C5 | WF-062 flake (`e2e/verification/console.spec.ts:132`) | KNOWN_ISSUES | Runs in the M3 regression: capture the trace on the next failure; consider uuid-v7 fixture ids |
| C6 | **Reviewer R-4**: `hold` refused for `inquiry` rules until M3 | reviewer M2 R-4, KNOWN_ISSUES | §9 D3 (B-70, FF_TRADE_HOLD) |
| C7 | **BR-SUP-03** suspension withdraws open RFQ quotations | M1 ASUP-03 note in API_INVENTORY ("enforced by … M3 queries") | System withdraw (reason "Supplier suspended", audit, buyer notice under B-68) on ASUP-03, plus an API test |
| C8 | UX-6: buyer links to M3/M4 pages gated (fixed in M2, 7766d0b) | ux-reviewer M2 UX-6 | Flip FF_RELEASE_M3_QUOTING (§3); supplier and admin sidebars still link to unbuilt M4/M5 pages (§9 D4) |
| C9 | F-INQ-01 success state and INQ-01 notification links | T2-19, notify registry | Link the success state to `/buyer/inquiries/:id`; serve `/supplier/inquiries/INQ-…` |
| C10 | Security L-3 (company-wide private upload reads) | security M1 L-3 | Purpose-based reads for `rfq_attachment` / `quotation_attachment` across companies (§3) |
| C11 | Security L-6/L-7 (B-67 abuse limits, FF_ABUSE_LIMITS off) | security M2 | M3 adds message and RFQ writes: keep the 60/min write limit on INQ-05, SINQ-04, RFQ-01/03, SQT-02/05 |
| C12 | WF-011 "Trending by inquiries" (D-10, on in staging) | BR-DISC-16 | Real data now; check the hub after M3 seed |
| C13 | QA N1 supplier ticket screen | QA M2 N1 | Not M3: F-SUP-08 `/supplier/support` is M5 |

## 9. Gaps, conflicts and decisions
### Wireframe vs ruling / spec (ruling wins; spec beats wireframe-only content)
| WF | Wireframe shows | Ruling / source | Build |
|---|---|---|---|
| WF-014/015 | 2-step create, no preview | 04 §9: 4 steps + preview + confirmation | §9 D1 |
| WF-014…019 | "Buyer Portal" header, "Cart", "Invoices & Receipts" nav, footer contact, © 2025 | BR-ACC-07, D-01, D-18/19, D-23 | M0/M2 shell already applies them |
| WF-016 | Public "RFQ Marketplace" feed of other buyers' RFQs | 03 §C, 04 §9, BR-RFQ-03 | Buyer's own RFQ list with spec tabs (BR-RFQ-20 rejected) |
| WF-017 | Messages panel on the RFQ | none (05 §8: no buyer contact before a quote) | Off (B-71) |
| WF-017 | "Quotes close on 05 Dec … then award one" | BR-RFQ-05 (08 §D): deadline passed without award → Expired | Award before the deadline or extend it (BR-RFQ-10) |
| WF-018 | "Award & Place Order", "creates a Draft order you confirm at checkout" | D-01, BR-RFQ-08, BR-ORD-28 rejected | "Accept quotation"; order created in Pending Supplier Acceptance |
| WF-018 | Rating, "Best rated", on-time %, disputes (12 mo) rows | B-23 (off), 04 §10 rows | No ratings; metrics "—"; no disputes row; labels "Lowest" / "Fastest" only (BR-QT-10) |
| WF-018 | "Verified Exporter (ERC)" | BR-VER-14 | Verified / Verified Exporter / Audited |
| WF-018 | "Export Comparison" | B-38 | FF_EXTRA_EXPORTS (off) |
| WF-019 | "Messages" title, "Buy Now", "New Inquiry" | 04 §8, D-01 | "Inquiries"; "Request order" behind FF_RELEASE_M4_ORDERS; "New inquiry" links to `/search` (an inquiry needs a product or supplier) |
| WF-019 | Status stepper Sent → Awaiting Supplier → Replied → Quoted → Closed | 08 §C, B-05 | `Awaiting Supplier` only with FF_INQUIRY_STATUS_AUTOMATION |
| WF-045 | "Verified buyer", Saved Replies, "Attach Quotation", "Mark as Closed"; no notes, assign, convert | 05 §7, B-72, B-73 | "Email verified"; saved replies off; "Send quotation"; "Close inquiry"; internal notes and assign built; Convert to order M4 |
| WF-046/047 | Quotation Templates, freight (DAP) line | B-08 | Off |
| WF-048 | "Revised" and "Not Selected" rows; "View Order" | 05 §9 tabs; D2 | §9 D5; View Order behind FF_RELEASE_M4_ORDERS |
| WF-067 | Only RFQ list drawn; "Duplicate ×3" flag; "Visibility: Public"; "Suspend Buyer" | 06 §8 (three lists), BR-PRD-12 (duplicates rule), BR-RFQ-03 | Inquiries and quotations lists too; duplicates via a D-09 rule; "All verified"; link to the user page |
| WF-014…067 | Companies and IDs not in spec 11 (Padma Home Textiles, Sundarban Leather Works, Karnaphuli Ceramics, QT-55xxx, INQ-31xxx) | D-20 | Seed uses spec 11 companies and IDs |

### New blockers logged (BLOCKERS.md, all `open`, founder)
B-68 trade notification events (BR-NOT-20, FF_NOTIFY_TRADE_EVENTS) · B-69 order fields on accept / ship-to (BR-ORD-32, FF_ACCEPT_SHIP_TO) · B-70 hold for review on trade content, review M2 R-4 (BR-ADM-16, FF_TRADE_HOLD) · B-71 RFQ / quotation messages (BR-RFQ-18, FF_RFQ_MESSAGES) · B-72 supplier RFQ feed semantics (BR-RFQ-19, FF_RFQ_FEED_RULES) · B-73 saved and quick replies (BR-INQ-17, FF_SAVED_REPLIES) · B-74 reject reasons, revision fields, un-shortlist (BR-QT-12, FF_QUOTATION_REASON_CODES) · B-75 escalation in trade monitoring (BR-ADM-15, FF_TRADE_ESCALATION) · B-76 audit exemption for read receipts and RFQ save / not interested (BR-GEN-24, no flag; rows written).

### Decisions needed (CTO)
**D1. RFQ create steps (WF-014/015 vs spec 04 §9).** The wireframes draw two steps ("Product & Qty", "Terms, Incoterm, Attachments") with no preview; 04 §9 specifies a 4-step stepper (Product · Quantity & price · Delivery & shipping · Payment & visibility) with a live summary rail, a read-only Preview with edit links, Submit and a confirmation.
- (a) Spec content and order in the wireframe's style: WF-014 = steps 1–2, WF-015 = steps 3–4 + Preview + Submit, one stepper showing four steps, summary rail on every step; both WF tags cover the flow.
- (b) Two steps as drawn, with every 04 §9 field placed into them, plus the spec Preview.
- (c) Two steps as drawn, fields only as drawn. Not acceptable: drops spec fields (frequency, packaging, shipping method, visibility, certifications).
- **Recommendation: (a).** Same reasoning as M2 D7 (spec is the source of requirements; wireframe sets the visual style) and the two wireframe titles map cleanly onto 1–2 and 3–4.

**D2. Orders created in M3, order screens in M4.** Accepting a quotation must create the order in Pending Supplier Acceptance (GOALS, BR-RFQ-08), but `/buyer/orders/:id`, `/supplier/orders/:id`, ORD-05/06 and SORD-01/02 are M4 and sit behind FF_RELEASE_M4_ORDERS. WORKFLOWS J2 step 9 and BR-NOT-06 deep links point at those pages. The 5-day auto-cancel job (BR-ORD-05) is also M4.
- (a) M3 stops at creation: BQT-06 returns the order; the RFQ detail, compare page, inquiry thread and supplier quotation show "Order ORD-… created · Pending Supplier Acceptance" as text (no link while the M4 switch is off); BR-NOT-06 notifications are sent now and link to the quotation (buyer `/buyer/rfqs/:id` or `/buyer/inquiries/:id`, supplier `/supplier/quotations/:id`) until M4 switches the link; J2 ends with the API/DB assertion plus that UI text; WORKFLOWS J2 step 9 moves to M4. Orders created in M3 wait in Pending Supplier Acceptance until M4's auto-cancel job ships (staging data only).
- (b) Pull a read-only order detail (ORD-06, SORD-02 and two pages) into M3.
- (c) Defer BR-NOT-06 to M4. Not acceptable: the rule is approved and the event happens in M3.
- **Recommendation: (a).** It meets the GOALS exit exactly, adds no M4 screens, and keeps D2 of M2 ("no button links to a page that returns 404").

**D3. Hold for review on trade content (review M2 R-4).** BR-PRD-12 (approved) lets D-09 rules "flag or hold for human review", but no source says what a held inquiry, RFQ or message is: no status for it in 08 §C/§D, and no staff action to release or refuse it. M2 refuses `hold` for inquiry rules (422 `not_available`).
- (a) Keep that refusal as the default and extend it to `rfq` and `message` targets; build B-70's default (held content invisible to the other party and not notified until staff Release or Close in WF-067) behind FF_TRADE_HOLD, off.
- (b) Build hold now without a flag, reading BR-PRD-12 as approval of the whole mechanism.
- **Recommendation: (a).** The mechanism is approved but its outcome is not; (a) follows CLAUDE.md and closes R-4 without inventing a state.

**D4. Supplier and admin navigation to unbuilt pages.** UX-6 gated only the buyer shell. The supplier sidebar links Orders, Shipping (M4) and Finance (M5); the admin sidebar links Orders, Shipments, Finance, Disputes and Audit (M4/M5). M3 screens live in these shells, so the M3 review will meet the same "no link to a 404" finding.
- (a) Gate supplier Orders/Shipping and admin Orders/Shipments with the existing `orders` gate (FF_RELEASE_M4_ORDERS) now, and add one more release switch, `FF_RELEASE_M5_MONEY_SUPPORT`, for the M5 targets (ADR-007 §8 amendment).
- (b) Leave them and record a known issue until M4/M5.
- **Recommendation: (a).** Same rule as M2 D2, two-line change in `nav-config.ts`.

**D5. Supplier quotation tabs (WF-048, 05 §9).** 05 §9 lists tabs Draft · Submitted · Revision requested · Accepted · Rejected · Expired · Withdrawn; the status machine also has `Revised` and `Not Selected`, which WF-048 shows as row statuses.
- (a) Spec tabs; `Revised` rows under Submitted (waiting for the buyer) and `Not Selected` rows under Rejected (closed without award), each row with its exact status badge (BR-GEN-01).
- (b) Add two tabs, Revised and Not selected.
- **Recommendation: (a).** Keeps the spec tab set and every status visible.

**D6. API fixes for api-architect.** Add ATRD-12 (in) and the 12 proposed operations in §3; apply the six inventory fixes in §3 (SQT-09…12 and ATRD-08 → proposed, SRFQ-03/04 and ATRD-10 roles, audit `yes` on INQ-06, SINQ-05, SRFQ-03/04/05); write the contract details in §3; detail all M3 outlines to full before implementation.
- **Recommendation: accept.**

## 10. Out of scope for M3
| Item | Why | Milestone |
|---|---|---|
| Supplier accept / reject / request changes on orders, processing, shipments, tracking, delivery confirmation (WF-020–027, 049–052, SORD-*, ORD-*) | GOALS M4, 13 Phase 4 | M4 |
| Order pages and links (buyer and supplier order detail, order confirmation WF-023) | M4 screens behind FF_RELEASE_M4_ORDERS (§9 D2) | M4 |
| 5-day auto-cancel, 7-day auto-confirm, clearance jobs (BR-ORD-05, 16) | Order lifecycle jobs, GOALS M4 | M4 / M5 |
| Supplier "Convert to order" from an inquiry (SINQ-08, BR-INQ-07, F-ORD-13) | Creates a Draft order the buyer confirms in M4 order screens | M4 |
| Direct order request ("Request order", D-01) | WF-020–022 | M4 |
| Buyer dashboard RFQ / inquiry widgets (F-ORD-05, BDASH-01) | WF-024 | M4 |
| Notification centre pages `/buyer/notifications`, `/supplier/notifications` (F-NOT-01) | WF-055, WF-114; the M0 bell panel already lists M3 notifications | M5 |
| Support lookup across RFQs and inquiries (TKT-14), supplier tickets (F-SUP-08) | Support console | M5 |
| Admin dashboard trade KPIs (ADASH-01) | 06 §2, GOALS M5 | M5 |
| Payment capture, gateways, payouts | D-01, D-03, D-07, D-24 | never in V1 |
| Supplier ratings, trust score, response-rate formulas | B-23 flags off | founder |
| GA4, Meta Pixel/CAPI, feeds | D-11 | post-V1 |
| SMS / WhatsApp notifications | BR-NOT-16 | not V1 |
| "Pick & Pack", "Payouts", "Cart" nav items drawn in M3 wireframes | D-05, D-03, D-01 | not V1 |

## 11. Milestone-end check (to run before the M3 gate)
- Every WF-ID in §1 (12) is `Done` with evidence and an `@WF-xxx` test; `@J2` passes (`trace-check M3`).
- The GOALS inquiry journey (inquiry → reply → quotation) passes as its own e2e file (for example `e2e/journeys/m3-inquiry-quotation.spec.ts`, tagged with its WF-IDs; `@J1` stays the full M5 journey).
- Every M3 API row is `done` with tests, including ATRD-12 and the proposed rows added by D6.
- Every state change on inquiry, RFQ and quotation is server-enforced (409 outside WORKFLOWS) and writes an AuditLog row in the same transaction; the order created on accept writes its own row.
- Every proposed rule in §4 runs with its flag off; FF_RELEASE_M3_QUOTING is on in code and the M2 e2e suite passes with it on; FF_RELEASE_M4_ORDERS stays off and no M3 screen links to an order page.
- Permission tests per §6, including unverified / exporters-only / invited RFQ visibility and suspended-supplier read-only.
- CRON-02 and CRON-03 are covered with a controllable clock and join the staging-cron workflow (D-26).
- M1 and M2 still pass (`./scripts/verify.sh M1`, `M2`).
- Nothing listed here has been silently dropped. Any descoping needs a DECISIONS entry.

## CTO decisions (1 Dec 2026)
- **D1 RFQ create steps:** accepted as recommended. The content of spec 04 §9 (4 steps plus preview) in the wireframe style: WF-014 holds steps 1–2, WF-015 holds steps 3–4 and the preview. The spec wins on content, the wireframe on layout.
- **D2 Orders created in M3, order screens in M4:** accepted, with one addition. Accepting a quotation creates the order in `Pending Supplier Acceptance` in the same transaction, with an audit row (CLAUDE.md order machine; BR-ORD rules as recorded). The UI shows "ORD-… · Pending Supplier Acceptance" as plain text, and order notifications link to the quotation until M4. **J2 must still assert the created order** (status, buyer, supplier, quotation link, money in minor units) through the API or DB. GOALS.md M3 requires it; only the order screens wait for M4. `FF_RELEASE_M4_ORDERS` stays off.
- **D3 Holding trade content for review (M2 reviewer R-4, B-70):** accepted. Keep refusing `hold` as the default and extend the refusal to targets `rfq`, `quotation` and `message`. The release/close behaviour is built behind `FF_TRADE_HOLD` (off) and stays `proposed` until the founder rules on B-70.
- **D4 Supplier and admin sidebars linking to unbuilt pages:** accepted. Links to M4 pages are gated by `FF_RELEASE_M4_ORDERS`. A new code-only release switch, `FF_RELEASE_M5_MONEY_SUPPORT` (off), gates links to M5 pages. It is registered like the M3/M4 switches, and an e2e check asserts that no visible nav link returns 404.
- **D5 Supplier quotation tabs:** accepted. The spec's tabs: Revised quotations are listed under Submitted, Not Selected under Rejected, and each row shows its exact status badge.
- **D6 API fixes:** accepted. The api-architect adds ATRD-12 and the 12 proposed operations (each with `x-feature-flag`, flag off), marks SQT-09…12 and ATRD-08 proposed, narrows the SRFQ-03/04 and ATRD-10 roles to spec 12, and makes the five "no audit" writes audited per BR-GEN-07. The exception is the B-76 items (read receipts, RFQ saves), which keep the proposed default until the founder rules.
  - *Clarification (1 Dec 2026, raised in the T3 plan):* the five writes are exactly the B-76 items, and the B-76 default is that audit rows **are** written. So all five are audited (BR-GEN-07). Dropping them stays a founder decision on B-76.

