# M4 UX review

Agent: ux-reviewer (read-only) · Date: 2 Dec 2026 · Branch `m4-fulfilment` at `f3b4352`. Later commits up to `e245f0d` (T4-43) are server, DB and doc fixes. They do not touch the screens reviewed here, and every file:line below was re-checked on `e245f0d`.

## Method
- **Environment.** I ran the app in a throwaway detached worktree with `next start --port 3744` and `APP_ENV=test`. It used a freshly migrated and seeded throwaway database created by `scripts/with-db.mjs` on the local cluster on port 54329. Port 3100 was not touched and no `.env*` file was read. Afterwards I stopped the server, confirmed the database had been dropped, and removed the worktree.
- **Accounts.**
  - Buyers: Emma (BUY-2001 Owner), Lena (BUY-2001 Viewer), Daniel, Sophie, James, Marco, Lars and Kenji. Kamal, a supplier-only user, was used for the buyer denied state, and a guest was redirected to sign-in.
  - Suppliers: Kamal, Rezaul, Shamim, Nasreen, Sadia, Mahbub, Tahmina, Alamgir and Monir. From SUP-1001: Mizanur (Viewer), Shafiq (Logistics), Rehana (Finance) and Tariq (Sales). Also Delwar (SUP-1022, suspended), Rafiqul (Not Started), and Emma for the supplier denied state.
  - Staff: operations, finance, moderator, verification and support. Each had TOTP enrolled through the real endpoints (`e2e/auth/staff-api.ts`).
- **Captures.** 298 route/state captures at 375, 768, 1280 and 1440. Some states were captured at 375 and 1280 only. Each capture had a page-level overflow check, a count of solid-orange buttons, a scan for lorem, `undefined`, `NaN`, `Invalid Date` and `[object`, and a non-`24 Nov 2026` date scan.
- **Extra checks.** About 40 dialog and flow screenshots, plus an in-table horizontal-scroll probe at every width.
- **Error and empty states** were forced by intercepting client `GET /api/v1/**` calls, returning a 500 or an empty `items` list.
- **End-to-end flows**, all in the throwaway DB:
  - Emma used "Request order" on PRD-5204. It went straight to the cart as Draft ORD-24055. She then went through Review & shipping, Payment & confirm and Place Order, and reached the confirmation screen ("Auto-cancels on 8 Dec 2026… (5 days left)").
  - Rezaul opened the pending order and opened the Accept and Reject dialogs.
  - Tahmina opened Convert to order on INQ-3307.
  - Daniel opened Confirm Delivery (Good, Damaged or Short, an optional photo and a note).
  - Operations opened the Put On Hold, Mark Delivered and Nudge Supplier dialogs.
- **Sources compared:** `design/wireframes/WF-*.dc.html` (text and `tz-btn-*` classes); spec 04 §7, §11 and §12, 05 §10 and §11, 06 §9 and §10, 10 and 02 (orange budget); DECISIONS D-01, D-02, D-05, D-06 and D-24; and the CTO decisions D1–D12 plus the wireframe-vs-ruling table in `docs/reviews/M4/scope.md` §9. Screenshots stay in the session scratchpad and are not committed.
- **Not reported again:** the ruled-out wireframe content listed in scope §9 (see "Rulings applied") and the M3 carry-overs that M4 did not change (UX-15 native date placeholder).

## Global checks that passed
- **No page-level horizontal overflow** in any of the 298 captures or the dialog shots, at any width. Exceptions are wide tables that scroll inside their own card (UX-1, UX-2, UX-3).
- **No bad text.** No lorem, `undefined`, `NaN`, `Invalid Date` or `[object`. Dates read `12 Dec 2026` or `5 Jan 2027`. The short forms ("25 Nov", "5 Dec") appear only inside seeded free-text notes.
- **Rulings applied:**
  - **D-01 / D-24:**
    - The cart is the company's Draft orders, one per supplier, with "Each supplier becomes a separate order… auto-cancel after 5 days".
    - Shipping is the incoterm only ("$0.00 per agreed incoterm").
    - Payment terms are instructions only ("Tenzen does not take payment…").
    - There is no platform fee line, no "bank details shared" line and no Download Receipt.
  - **D-02:** "Create shipment" with manual tracking. The text "Tracking events are updated by the supplier and Tenzen operations. Live carrier feeds are not part of V1." appears on WF-027, WF-051, WF-052 and WF-098. There is no AWB, Pick & Pack or Certificate-of-Origin requirement, and documents go up to 20 MB with none required to mark Shipped (B-32).
  - **D-06:** no Request Return / Refund on WF-026 or WF-095. Raise a Dispute and invoices are hidden (M5 switch off).
  - **CTO D5:** the supplier order page shows the buyer's company and contact once the order has been placed.
  - **D9:** `/buyer/shipments` is a list with All / Active / Delayed / Missing tracking / Delivered.
  - **D12:**
    - The effective status "Cancelled — not accepted in time" shows on buyer, supplier and admin rows and details.
    - The supplier detail says "The acceptance deadline (30 Nov 2026, 09:00 UTC) has passed…" with no Accept.
  - **Spec 08 §B captions on WF-091:** "Buyer confirms delivery. Auto-confirms after 7 days", "Disputed — A flag, not a step", and "These periods are fixed in V1".
  - **WF-070:** the on-time chart is hidden (B-23).
  - **WF-098:** no EXC incident record (B-32 off). The page is the shipment detail with Nudge Supplier, Mark Delivered and Put Order On Hold.
- **States:**
  - **Empty:**
    - "Your cart is empty" with Browse Products, "No orders yet", and "No shipments yet" with Go to Orders.
    - The supplier sees "No orders yet" with Go to Inquiries, and "Nothing to prepare" on the Shipping tabs.
    - Admin sees "No shipments yet".
  - **Error:** "We couldn't load your orders / your shipments / your dashboard / this order", each with Try Again and Contact Support.
  - **Denied:**
    - Supplier-only user on `/buyer/*`: "You don't have access to the Buyer workspace" with Set Up a Buyer Account.
    - Buyer on `/supplier/*`: the same pattern.
    - Moderator and verification staff on `/admin/shipments`: "You don't have access to Shipment Monitoring" with Go to Admin Console.
    - A guest is redirected to sign-in with `next=`.
  - **Not found:**
    - Buyer: "Order not found · This order doesn't exist or belongs to another company" with Go to Orders.
    - Supplier: "Order not found" for another company's Draft ORD-24040.
  - **Viewer / role:**
    - Lena (buyer Viewer) and Mizanur (supplier Viewer) get no action buttons.
    - Finance can't use any shipment write.
    - Logistics can add documents.
    - Payment amounts are masked for operations ("Hidden. Payment amounts need finance access.") and shown to finance (BR-FIN-11).
  - **Special states:**
    - Missing tracking (WF-027): "The supplier hasn't added tracking yet" with Remind Supplier.
    - Delayed: "Was 26 Nov 2026" and a delay note.
    - The suspended supplier's order continues under B-90 off.
- **Confirmation dialogs** name the object and the consequence, for example:
  - "Accept order ORD-24055 (Hamburg Home GmbH)? … Payment tracking starts as Awaiting Payment."
  - "Reject order … This can't be undone." (reason required)
  - "Confirm delivery of ORD-24046? … You can't undo a confirmation."
  - "Mark order ORD-24044 (shipment SHP-7737) delivered?" (evidence and reason required)
  - "Convert INQ-3307 to an order … Prefilled from quotation QT-1053."
- **M4 entry points (switch on):**
  - "Request order" on WF-004 cards, the WF-006 PDP action row and the WF-007 375 action bar. It is outline, not orange, and lands in the cart.
  - "Request order" on WF-019 (INQ-3307), and "Order ORD-24018 · In Transit" on INQ-3301.
  - "Convert to order" on WF-045, and "View Order ORD-24018" on a converted inquiry.
  - Buyer sidebar ORDERS › Orders, Shipments and bottom-nav Orders. Supplier sidebar FULFIL › Orders, Shipping. Admin OPERATIONS › Orders, Shipments.
  - No M5 link is visible.

## Findings

| ID | Severity | WF-ID | File:line | Expected | Actual |
|---|---|---|---|---|---|
| UX-1 | should-fix | WF-025 | `apps/web/src/components/buyer/orders/order-list.tsx:312` | Spec 04 §11 columns (ID, items, supplier, total, order status, payment status, shipment ETA) are visible on desktop (spec 10), with the row action reachable. | `tableFrom="4xl"` gives the table, but beside the 256 px sidebar it needs **330 px of sideways scroll at 1280 and 170 px at 1440**. Payment is cut mid-badge ("Awaiting Pay…"), and Shipment ETA and **View** are off-screen with no scroll hint. Order IDs and dates wrap onto 2–3 lines ("ORD-/24052", "15/Nov/2026"). Fix: drop or merge a column (Payment under Status, as M3 UX-1 did for Unit/Total), `whitespace-nowrap` on ID and date, or cards up to `5xl`. |
| UX-2 | should-fix | WF-068, WF-070 | `apps/web/src/components/admin/orders/monitor-screen.tsx:433`; `apps/web/src/components/admin/shipments/list-screen.tsx:288` | The row actions (Open, Flag, Clear Flag) are visible at 1280. | At 1280 the orders table is 1045 px in a 958 px card, so Open, Flag and Clear Flag are clipped to "O", "Fl" and "C". The shipments table is 987 px in 958 px, so Open is clipped. Both fit at 1440. Fix: narrower Buyer → Supplier and Exception columns, an actions menu, or `tableFrom="5xl"`. |
| UX-3 | should-fix | WF-051 | `apps/web/src/components/supplier/shipments/shipment-dashboard.tsx:463` | The Shipping table fits at 1440 (spec 10). | `tableFrom="5xl"` switches to the table at 1440 (cards at 1280), and that table needs **252 px of sideways scroll** on the In transit tab (Kamal, SHP-7731). The trailing status and action columns are off-screen. Fix: same as UX-2. |
| UX-4 | should-fix | WF-049, WF-068 | `apps/web/src/components/supplier/orders/order-list.tsx:321`; `apps/web/src/components/admin/orders/monitor-screen.tsx:432` | Mobile cards (spec 10) keep the title readable. | At 375 the long badge "Cancelled — not accepted in time" (and "Pending Supplier Acceptance") sits beside the title. The title column shrinks to about 50 px, giving "ORD-/24019" and "300TC/Cotton/Percal/e Bed/Sheet Set/(Quee/n)" (Tahmina's list; admin monitor ORD-24041, ORD-24019, ORD-24002). Fix: `mobileStatus="below"`, which `DataTable` already supports and `supplier/products/product-list.tsx:497` already uses. |
| UX-5 | should-fix | WF-049, WF-068, WF-091 (D12) | `apps/web/src/server/services/supplier-orders.ts:479`; `apps/web/src/server/services/admin-orders.ts:377`; `apps/web/src/components/supplier/orders/labels.ts:40` | Tab counts and lifecycle counts follow the same effective status the rows show (CTO D12: the effective deadline is the truth before CRON-04 runs). | Tahmina's "To Accept (2)" lists two rows, both badged "Cancelled — not accepted in time", with nothing to accept. The WF-091 map shows "Pending Supplier Acceptance 3", but all three (ORD-24002, ORD-24019, ORD-24041) are effectively cancelled. The counts and tab filters use the stored `status`. Fix: count and filter past-deadline pending orders as cancelled (effective status). |
| UX-6 | should-fix | WF-026, WF-095 | `apps/web/src/components/buyer/orders/order-detail.tsx:562` | Deadline copy matches the clock. `packages/ui/src/lib/orders.ts:221` has a "passed" sentence ("Delivery confirms automatically (due …)"). | ORD-24046 (Daniel), on 2 Dec: "Delivery auto-confirms on **30 Nov 2026** if you take no action." That is a past date in the future tense, next to the chip "Auto-confirm due". The sentence is hard-coded, not taken from the shared deadline helper. Fix: render `OrderDeadline`'s `sentence` (buyer viewer), which already handles "passed". |
| UX-7 | should-fix | WF-024 | `apps/web/src/components/buyer/dashboard/dashboard.tsx` | Spec 04 §7: header actions **Post RFQ** + Find suppliers; Saved suppliers; Recent activity feed; Quick actions (Post RFQ, Browse categories, Contact support). WF-024 also draws Active Shipments with Track All. No ruling or scope line drops these. | It renders KPI tiles, Needs your attention, Active orders, Recent RFQs & Inquiries, Saved Products and Recently Viewed. It has no Find suppliers, Saved suppliers, Recent activity, Quick actions or active-shipments block, so shipments are reachable only through the KPI number and the sidebar. At 1280 the Recent RFQs card sits alone in a half-width column with an empty right half. Fix: add the missing §7 blocks (an active-shipments list fills the empty column), or record a CTO ruling that narrows §7. |
| UX-8 | nit | WF-023 | `apps/web/src/components/buyer/orders/checkout/confirmation.tsx:120-122` | The confirmation reflects the order's current state. | `/buyer/orders/ORD-24041/confirmation` (effectively cancelled) still says "Order placed · ORD-24041 was sent to Nakshi Home Textiles. You'll be notified when they accept it." above the badge "Cancelled — not accepted in time". Use a neutral title, or say "This order was cancelled" when it is no longer pending. |
| UX-9 | nit | WF-050, WF-052, WF-024 | `apps/web/src/components/supplier/orders/order-detail.tsx:546,563` (+ composer Send Reply); `apps/web/src/components/supplier/shipments/shipment-detail.tsx:209,532`; `apps/web/src/components/buyer/dashboard/dashboard.tsx:153` | Spec 02 orange budget: one solid orange button per view region. WF-050 Mark Processing / Ready for Shipment are `tz-btn-secondary`. | Supplier order detail: Start Processing / Mark Ready for Shipment / Accept Order **and** Send Reply are both solid (same class as M3 UX-6). Shipment SHP-7736: Mark Shipped (header) **and** Add Event. Dashboard: New RFQ plus 4 × solid Contact Supplier on the saved cards (the shared M2 ProductCard; the wireframe draws them primary, and M3 UX-2 moved repeated card CTAs to outline-brand). |
| UX-10 | nit | WF-024 | `apps/web/src/components/buyer/dashboard/dashboard.tsx:153, 353` | Spec 04 §7 header action "Post RFQ" (header and footer also say "Post RFQ"). Delivered orders show their delivery date, not an ETA. | The button is "New RFQ". Active orders show "ORD-24049 Delivered · Step 8 of 10 · **ETA** 15 Nov 2026". |
| UX-11 | nit | WF-069, WF-098 | `apps/web/src/components/admin/common/ui.tsx:187` | Not-found offers a safe exit (spec 10). This is M3 UX-14, now also on the M4 detail pages. | `/admin/orders/ORD-99999` and `/admin/shipments/SHP-99999` show "We couldn't find this record" with only an orange "Try Again", and no breadcrumb or "Back to Orders / Shipments". |
| UX-12 | nit | WF-025, WF-026 | `apps/web/src/components/buyer/orders/order-list.tsx:147`; `apps/web/src/components/buyer/orders/order-detail.tsx:361` | A Draft has not been placed. One label per action. | The Draft row ORD-24040 shows its creation date under "Placed" (the detail correctly says "Created 27 Nov 2026"). The Draft detail offers "Cancel Order", while the cart offers "Delete Draft" for the same Draft. |
| UX-13 | nit | WF-026 | `apps/web/src/components/buyer/orders/order-detail.tsx:569` | WF-095 "Proof of delivery" means delivery evidence. | On In Transit ORD-24018, the heading "Proof of delivery" lists the bill of lading, the certificate of origin and the packing list. Call it "Shipment documents" until the order is Delivered. |
| UX-14 | nit | WF-026, WF-069 | order timeline labels (`order_events` kind `payment_status`) | Timeline entries say what changed. | "Payment status: updated · Tenzen" (ORD-24046) doesn't say to which status (for example "Payment tracking started: Awaiting Payment"). |
| UX-15 | nit | WF-045, WF-098 | Convert to order dialog; Nudge Supplier dialog | One dismiss label across confirmation dialogs. | Hold, Accept, Reject, Confirm Delivery and Mark Delivered use "Go Back". Convert to order and Nudge Supplier use "Cancel", which next to "Cancel Order" elsewhere reads like a destructive action. |
| UX-16 | nit | WF-021 (seed) | `packages/db/seed/fulfilment.ts` (ORD-24040, BUY-2004) | The seeded Draft demonstrates the checkout. | BUY-2004 (James) has no ship-to address, so ORD-24040 stops at Review & shipping with "Add a ship-to address first". The copy is correct, but the seeded cart cannot be checked out without editing settings. Give BUY-2004 an address, or seed the Draft for BUY-2001. |
| UX-17 | nit | WF-025 | `apps/web/src/components/buyer/orders/order-list.tsx:230` | Spec 10 / viewports: list filters collapse on mobile. | At 375 the five filters (search, status, supplier, two native `mm/dd/yyyy` dates) and Apply Filters fill the first screen before any order shows. |

## Per-screen summary
- **WF-020 Cart (D-01, D6):** Draft per supplier with qty edit, Remove, Delete Draft and "Checkout <supplier>". The empty state and the viewer read-only view work. There is no Order Summary rail on this step (the wireframe draws one); the subtotal is in the card. Findings: UX-16.
- **WF-021 Review & shipping:** items, ship-to from company addresses (radio, default marked), required incoterm, summary rail, and Back to Cart through the unsaved-changes guard. With no addresses: a warning with Add Ship-to Address and a disabled Continue with a reason. Matches.
- **WF-022 Payment & confirm:** BR-PAY-10 terms as instructions only, order review, "Placing the order sends it to … as Pending Supplier Acceptance…", and Place Order. Matches.
- **WF-023 Confirmation:** "Order placed", the items, and next steps with the live auto-cancel date. Download Receipt is not built (B-19). Findings: UX-8.
- **WF-024 Dashboard:** KPI tiles, Needs your attention (quotations, deliveries, Drafts), active orders (step n of 10), recent RFQs and inquiries, saved and recent. Findings: UX-7, UX-9, UX-10.
- **WF-025 Orders list:** filters, status, payment, ETA and the Disputed badge. Error and empty states work. Findings: UX-1, UX-12, UX-17.
- **WF-026 Order detail:** the 10-step lifecycle with dates and the current step, items and totals, shipping card, delivery panel, Activity / Documents / Messages tabs, payment tracking (one row, B-13), and supplier and shipping-terms cards. Draft, Rejected, Cancelled, On Hold, Disputed and auto-confirmed states all render. Findings: UX-6, UX-12, UX-13, UX-14.
- **WF-027 Tracking and `/buyer/shipments` (D9):** carrier link, timeline with CURRENT, documents, Confirm Delivery, delayed and missing-tracking states. Report Delay is not on the buyer page (05 §11). Matches.
- **WF-095 Confirm delivery:** dialog with Good / Damaged / Short, optional photo (JPG or PNG, 10 MB), note, the consequence line, and Go Back / Confirm Delivery. Proof of delivery shows the "Marked delivered on … by …" evidence. Findings: UX-6.
- **WF-045 Convert to order (D7):** prefilled from QT-1053 (items, currency, incoterm, payment terms), total, message to the buyer, and Create Draft Order. A converted inquiry shows View Order. Findings: UX-15.
- **WF-049 Supplier orders:** spec 05 tabs with counts, the auto-cancel countdown "Auto-cancel in 5 days, deadline 8 Dec 2026", and Review / Open / View Shipment. Findings: UX-4, UX-5.
- **WF-050 Supplier order detail:** Accept / Reject / Request Changes with "Accept or reject by 8 Dec 2026, 04:08 UTC…", Start Processing, Mark Ready for Shipment, order terms, buyer contact (D5), documents (20 MB), messages, and role-scoped actions. Findings: UX-9.
- **WF-051 Shipping:** To prepare / Ready / Shipped / In transit / Delayed / Delivered, and the D-02 note. Findings: UX-3.
- **WF-052 Shipment detail:** Mark Shipped, Report Delay, the add-event form (next allowed statuses), documents (none required), shipment details form with the carrier list, and the manual-tracking note. Findings: UX-9.
- **WF-068 Order monitor:** tabs, filters, exceptions first, exception and flag chips, age, Flag / Clear Flag, and the moderator read view. Findings: UX-2, UX-4, UX-5.
- **WF-069 Admin order detail:** parties and contacts, items, shipments, payment with BR-FIN-11 masking, documents, staff-only event log, ops notes, and Put On Hold with a reason. Findings: UX-11, UX-14.
- **WF-070 Shipment monitoring:** Top Exception Causes, spec tabs with counts, carrier filter, and ETA "(+9 d)". The chart is hidden (B-23). Denied for moderator and verification. Findings: UX-2.
- **WF-091 Lifecycle map:** spec 08 §B captions, live counts, side states and fixed automation rules. Findings: UX-5.
- **WF-098 Shipment exception (flag off):** shipment detail, delay note, order and parties, delivery and payment, Nudge Supplier, Mark Delivered (evidence required) and Put Order On Hold. Findings: UX-11, UX-15.
- **Entry points and nav (WF-004/006/007/019, switch on):** all present and resolving (see Global checks).

UX: BLOCKING=0 SHOULD_FIX=7
BLOCKING=0

## Fixes (T4-43)

Frontend fix loop (frontend-engineer). Every touched screen spec ran at all five widths (375, 390, 768, 1280, 1440) in a throwaway worktree on `E2E_PORT=3811` against a throwaway database from `scripts/with-db.mjs` (local cluster, port 54329): 14 specs (WF-020–027, WF-045, WF-049–052, WF-068–070, WF-091, WF-095, WF-098 and the M4 buyer QA spec), 350 of 355 passed on the first run; the 5 failures were one checkout assertion on the step heading's accessible name (fixed in `0229972`), after which `wf-020-023-checkout` and `wf-026-095-order-detail` re-ran 75 of 75 at every width. Also: lint and typecheck clean, unit 1529 of 1529, API 92 of 92 (`seed`, `buyer-orders`, `supplier-orders`, `admin-orders`).

| ID | Outcome | Commit | Test |
|---|---|---|---|
| UX-1 | WF-025: placed date under the ID ("Placed …", "Created …" for a Draft), supplier under the items, payment under the status; the table shows from `5xl` (1440 beside the sidebar) and fits with View inside the box; narrower, cards carry every 04 §11 field (status below the title). | `8ed63e4` | `wf-025-orders-list.spec.ts` "empty state, then rows…" (`expectTableFitsBox` at 1440, cards below, `order-date`) |
| UX-2 | WF-068 and WF-070 tables show from `5xl` (they fit at 1440 with Open / Flag / Clear Flag inside the box); 1280 and below use cards. | `8ed63e4` | `wf-068-091-orders.spec.ts` "an order past its acceptance deadline…" and `wf-070-098-shipments.spec.ts` "tabs with counts…" (`expectTableFitsBox` at 1440) |
| UX-3 | WF-051 merges Buyer / Destination, Method / Carrier, the three dates (Pickup, Dispatched, ETA) and Status / Clearance; the table fits at 1440 on In transit and Shipped (measured 1068 of 1068 px for SHP-7731, was 1320). | `8ed63e4` | `wf-051-shipping-dashboard.spec.ts` "tabs with counts, row columns and search" (`expectTableFitsBox`) |
| UX-4 | `mobileStatus="below"` on WF-049 and WF-068 (and the WF-025 cards). | `8ed63e4` | `wf-049-orders-list.spec.ts` (status box below the title on cards), `wf-068-091-orders.spec.ts` (same, admin cards) |
| UX-5 | ORD-05, SORD-01 and AORD-01 filter and count by the effective status, and AORD-03 counts it: a Pending order past its deadline counts and lists as Cancelled (`effectiveStatusWhere` / `effectiveStatusCounts` in `order-views.ts`, a `CASE` in the AORD SQL). OpenAPI `OrderStatusCounts` says so. | `037ce7b` | API: `buyer-orders`, `supplier-orders`, `admin-orders` "D12 (UX-5)…"; e2e: `wf-049-orders-list.spec.ts` (To Accept 1, Cancelled / Rejected 2, late row only under Closed), `wf-068-091-orders.spec.ts` (status filters) |
| UX-6 | The WF-026 delivery panel renders the shared `OrderDeadline` sentence (inline) next to the chip; a passed date reads "Delivery confirms automatically (due …)". | `f47866b` | `wf-026-095-order-detail.spec.ts` "a passed auto-confirm date reads as due…" |
| UX-7 | WF-024 gains Post RFQ + Find Suppliers in the header, Active Shipments with Track All (BSHP-03 `tab=active`, fills the column beside Recent RFQs), Recent activity (ORD-05 `sort=updated_desc`: latest order updates with status and date), Quick actions (Post RFQ, Browse Categories → `/#categories`, Contact Support → `/buyer/support`) and Saved Suppliers (SAVE-01 `itemType=supplier`). Each block loads and fails on its own. Not built: a feed of RFQ / inquiry / quotation events, because no endpoint serves dated activity for them (BDASH-01 recent RFQs and inquiries carry no dates); they stay in "Recent RFQs & Inquiries". The empty-state onboarding checklist was not in scope of this finding. | `28c2b7a` | `wf-024-dashboard.spec.ts` "the seed buyer's figures…" (each block against its API) |
| UX-8 | WF-023 says "Order cancelled" ("… was cancelled because <supplier> didn't accept it in time") or "Order rejected" once the order is no longer going ahead, and drops the next steps. | `f47866b` | `wf-020-023-checkout.spec.ts` "a Viewer sees the cart read-only…" (deadline moved past) |
| UX-9 | Saved product cards use the orange outline (new `ProductCard` `primaryVariant`); WF-050 Send Reply and WF-052 Add Event are secondary while a step action (Accept / Start Processing / Mark Shipped…) is the orange button (new `MessageComposer` `sendVariant`). | `28c2b7a`, `7563cc9` | `wf-024-dashboard.spec.ts` (one solid orange button in `main`), `wf-050-order-detail.spec.ts`, `wf-052-shipment-detail.spec.ts` (`data-variant`), unit `m2-components.test.ts` |
| UX-10 | Header button reads "Post RFQ"; a Delivered active order shows no ETA. | `28c2b7a` | `wf-024-dashboard.spec.ts` |
| UX-11 | Admin record pages show "We couldn't find this record" with Back to Orders / Back to Shipments instead of Try Again (`LoadFailure` `notFoundExit`). | `7563cc9` | `wf-069-order-detail.spec.ts`, `wf-070-098-shipments.spec.ts` (`not-found-exit`) |
| UX-12 | The Draft row says "Created …" instead of "Placed". Skipped: Draft detail "Cancel Order" vs cart "Delete Draft" — the server action differs (ORD-07 cancel vs ORD-04 delete) and renaming needs a product call on which one a Draft offers. | `8ed63e4` | `wf-025-orders-list.spec.ts` (`order-date` "Created") |
| UX-13 | The heading reads "Shipment documents" until the order is Delivered, then "Proof of delivery". | `f47866b` | `wf-026-095-order-detail.spec.ts` (both states) |
| UX-14 | The timeline names the new payment status ("Payment status: Pending Clearance"): `describeOrderEvent` now reads the `paymentStatus` key that order-state and the seed write (it read only `status`, so every entry said "updated"). | `4483f6d` | unit `orders.test.ts`; `wf-026-095-order-detail.spec.ts` (after confirm delivery) |
| UX-15 | Convert to order, Nudge, Create Shipment, Mark Shipped, Report Delay and Request Changes dismiss with "Go Back" (outline), like the other order dialogs. | `7563cc9` | `wf-070-098-shipments.spec.ts` (Nudge), `wf-045-convert-to-order.spec.ts`, `wf-049-orders-list.spec.ts` |
| UX-16 | BUY-2004 gets a default ship-to (Manchester, fictional), so ORD-24040 can be checked out. Seed stays deterministic (`uid("addr:BUY-2004:ship:manchester")`). | `182f2b1` | API `seed.api.test.ts` (addresses 7; BUY-2004 has one default ship-to) |
| UX-17 | Skipped: collapsing the WF-025 filters on mobile needs a new disclosure pattern for the filter form (a DS-level change across the list screens), not a cheap fix. | — | — |
| CTO (security L-3) | The WF-069 force-status picker lists `forceStatusTargets` (no On Hold, Payment Cleared or Completed). | `7563cc9` | `wf-069-order-detail.spec.ts` "force status change…" |
