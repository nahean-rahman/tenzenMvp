# M4 accessibility review

Agent: accessibility (read-only) · Date: 3 Dec 2026 · Branch `m4-fulfilment` at `f3b4352`.

**Result:** no blocking findings, 3 should-fix, 4 nits. No WCAG 2.1 AA failure stops a keyboard or screen-reader user from finishing an M4 order or shipment task. axe found no violations (AA or best-practice) on any in-scope route at 375 or 1440 px, or inside any M4 dialog or drawer. Every route has one visible `h1`, one `main` and a skip link, a record-specific title, and no horizontal overflow at 375. All 17 dialog and drawer variants I probed trap focus and return it to their trigger. The three should-fixes are:
- the QA S2 loading states on WF-026 and WF-027, which are still not announced;
- focus dropping to `<body>` on every step of the buyer order flow (Request order → cart → review → confirm → confirmation);
- focus dropping to `<body>` after a successful admin intervention on WF-069 and WF-098.

I could not reproduce the WF-098 mark-delivered nit: the message is shown and announced.

## Method
- I ran the app in a detached worktree of `f3b4352` on port 7440, built with `next build` and served by `next start` through `scripts/e2e.mjs`. Each run used a fresh throwaway database created by `scripts/with-db.mjs` on the existing local Postgres (54329), with migrations applied and the fictional seed loaded. `with-db` dropped each database at the end of its run. Afterwards I removed the worktree; nothing listens on 7440. I added no dependencies and changed nothing in the main tree.
  - One older throwaway database, `tenzen_run_mx3dn0yb_81a849` (created 30 Nov), is still on the cluster. It is not from this review, so I left it alone.
- I wrote a throwaway Playwright audit (never committed) on top of the repo's own M4 fixtures: `e2e/buyer/m4-order-fixtures.ts` (orders driven through the real API), `e2e/admin/order-fixtures.ts`, and a 2FA-enrolled `operations` staff session. All accounts and records were new and fictional. Projects were `chromium-375` and `chromium-1440`. The audit covered the following:
  - **axe.** `@axe-core/playwright` with wcag2a, wcag2aa, wcag21a, wcag21aa and best-practice. I scanned 37 route states per width, plus every dialog while it was open.
  - **Structure.** Per page: `h1` count, `main`, skip link, `document.title`, heading outline and horizontal overflow.
  - **Targets.** At 375, every visible control under 44 px in either dimension, counting a wrapping label's box as part of the hit area.
  - **Loading.** I held the page's GET API calls open and recorded the `role=status` / `aria-busy` regions in `main`.
  - **Dialog keyboard spec.** For each dialog and drawer: open it from its trigger with Enter, then record the role, the accessible name and description, and where focus starts. Then 25 Tab and 10 Shift+Tab presses, counting any focus that leaves the overlay. Then press Confirm while the form is empty and record focus, `aria-invalid`, `aria-describedby` and alerts. Then close with Esc or Go Back and record where focus lands.
  - **Live announcements and focus after success.** Buyer cancel and confirm delivery, supplier Start Processing, Mark Shipped and Report Delay, admin Hold, Mark Delivered and Nudge.
  - **Reduced motion.** `emulateMedia({ reducedMotion: "reduce" })` on the WF-095 dialog.
  - **Browser Back guard.** After a client-side navigation: WF-021 review (dirty incoterm), WF-052 shipment details (dirty container number) and the WF-045 convert drawer (dirty line). Each with Keep Editing, then Discard Changes.
  - **Keyboard checkout journey.** Cart → Checkout supplier → Continue to Payment → Place Order → confirmation.
- In-scope routes:
  - Buyer: `/buyer`, `/buyer/orders`, `/buyer/orders/ORD-…` (Draft, Pending, In Transit, Cancelled, not found), `/buyer/orders/ORD-…/confirmation`, `/buyer/orders/new` (cart, `step=review`, `step=confirm`), `/buyer/shipments`, `/buyer/shipments/SHP-…` (in transit, delayed).
  - Request order entry points: the product page (buy box at 1440, sticky bar at 375) and `/search`.
  - Supplier: `/supplier/orders`, `/supplier/orders/ORD-…` (Pending, Accepted, Ready), `/supplier/shipments`, `/supplier/shipments/SHP-…` (ready, in transit), `/supplier/inquiries/INQ-…` with the WF-045 drawer.
  - Admin: `/admin/orders` (+ search), `/admin/orders/ORD-…` (Pending, Processing), `/admin/orders/lifecycle`, `/admin/shipments`, `/admin/shipments/SHP-…` (ready, in transit).
- I also read the source of `OrderActionDialog`, `DeliveryConfirmDialog`, the M4 changes to `ReasonDialog` and `useUnsavedChangesGuard`, `lib/back-guard.ts`, `Button` (`disabledReason`), `LoadingRegion` / `SkeletonDetailPage`, `useReturnFocus`, `useRecordArrival`, the checkout steps, `request-order.ts`, and the buyer, supplier and admin order and shipment screens.

## Automated results

| Area | Routes (375 and 1440 px) | axe violations | Overflow at 375 | One h1, one main, skip link | Title |
|---|---|---|---|---|---|
| Buyer WF-020–027, WF-095 | 15 route states listed above | 0 | none | yes | per record ("ORD-… · Order", "SHP-… · Shipment tracking", "ORD-… · Order placed", "Review & Shipping · Checkout") |
| Request order (WF-004/006/007) | product page, search | 0 | none | yes | yes |
| Supplier WF-045, WF-049–052 | 8 route states | 0 | none | yes | per record ("ORD-… · {buyer} · Order", "SHP-… · Shipment", "INQ-… · Inquiry") |
| Admin WF-068–070, WF-091, WF-098 | 8 route states | 0 | none | yes | per record ("ORD-… \| Order Operations \| Admin Console") |
| Open dialogs and drawers | 17 variants (below) | 0 | — | — | — |

**Confirmed working:**
- **OrderActionDialog / ReasonDialog.** Tested on buyer Cancel; supplier Accept and Reject; admin Put On Hold, Extend Deadline, Force Status Change, Cancel Order, Mark Delivered and Put Order On Hold.
  - Each is an `alertdialog` named after the action and the order, e.g. "Put order ORD-24055 (Rupsha … Jute Mills Ltd) on hold?", with the consequence as its description.
  - Focus starts on the first extra field (date, status combobox, evidence file input), else the reason, else the confirm button for Accept.
  - 0 trap escapes in 35 Tab and Shift+Tab presses.
  - An empty Confirm focuses the first invalid field. Each invalid field has `aria-invalid="true"` and `aria-describedby`, and the errors appear as alerts ("Choose the new status.", "Add a reason to continue.").
  - Esc and Go Back return focus to the trigger.
- **DeliveryConfirmDialog (WF-095).**
  - It is an `alertdialog` named "Confirm delivery of ORD-…?" and described by the clearance consequence.
  - Focus starts on the condition radio group, and focus stays trapped. An empty Confirm focuses the group with `aria-invalid` and the alert "Choose the condition the goods arrived in."
  - While the photo is uploading, Confirm is `aria-disabled`, described by "Wait for the photo to finish uploading.", and stays focused.
  - On success, focus moves to the order notice, which is a polite live region ("Delivery confirmed. Payment clearance becomes eligible 3 days after confirmation…").
- **WF-098 mark delivered while the evidence is still uploading (the known nit): not reproduced.** Confirm moves focus to the evidence file input, and "Wait for the evidence to finish uploading." renders as `role="alert"`, visible and announced (`order-action-dialog.tsx:223-227`, set by `ReasonDialog`'s `attempted`). The nit is resolved.
- **Supplier dialogs.**
  - Request Changes, Create Shipment, Report Delay and Mark Shipped are named `dialog`s with descriptions, trapped, with field errors as alerts plus `aria-invalid` / `aria-describedby`, and focus restored on close.
  - After Start Processing or Mark Shipped, focus moves to the notice ("Processing started", "SHP-… was marked shipped").
  - Supplier detail pages focus their `h1` on arrival (`useRecordArrival`).
- **WF-045 convert drawer.**
  - It is a named `dialog` ("Convert INQ-… to an order") with a description, trapped, and focus returns to "Convert to Order".
  - An empty Create Draft Order focuses the first invalid line field.
  - Esc on a dirty drawer opens "Discard unsaved changes?" with focus on Keep Editing, and Keep Editing returns focus to the edited field.
- **Browser Back guard (after a client-side navigation).** Tested on WF-021 review, WF-052 shipment details and the WF-045 drawer. Back keeps the URL and opens the alertdialog with focus on Keep Editing. Keep Editing returns focus to the field. Discard Changes completes the Back. On supplier pages focus then lands on the destination `h1`; on the buyer cart it does not (A11Y-02).
- **Admin Nudge Supplier.** It is a named dialog, trapped, and focus returns to the trigger after Nudge and after Esc.
- **Loading states.** These all expose a labelled `role="status"` with `aria-busy`:
  - every list (orders and shipments for buyer, supplier and admin);
  - the buyer dashboard and the cart;
  - WF-023, WF-050 and WF-052;
  - WF-069 / WF-098 ("Loading order", "Loading shipment");
  - WF-091.
- **Request order.**
  - At 1440 it is a 185×48 button in the buy box. At 375 it is a 92×50 button in the sticky bar.
  - For a Viewer it stays focusable, is `aria-disabled`, and is described by "Your buyer role is Viewer. Ask your company Owner for Manager access to request orders."
  - A failure is reported through an error toast.
- **Reduced motion.** With `reduce`, the dialog animation is 0.01 ms (`theme.css:104-111`), and so are the skeleton pulse and the drawer slide. No M4 code scrolls smoothly or animates in JS.
- **Colour.** axe reported no colour-contrast results, and status chips carry text labels.

## Findings

| ID | Severity | WCAG SC | WF-ID / component | file:line | Problem and how to reproduce | Fix |
|---|---|---|---|---|---|---|
| A11Y-01 | should-fix | 4.1.3 Status Messages | WF-026 order detail, WF-027 shipment tracking (QA S2) | `apps/web/src/components/buyer/orders/order-detail.tsx:175-181`; `apps/web/src/components/buyer/orders/shipments.tsx:311-317` | **Confirmed still open.** Hold `GET /api/v1/buyer/orders/ORD-…` (or `/buyer/shipments/SHP-…`) and open the page. The only content in `main` is `SkeletonDetailPage`, which is `aria-hidden`, inside a plain `div`. There is no `role=status`, no `aria-busy` and no `h1`, so a screen reader hears nothing while the page loads, on both widths. The supplier (`LoadingRegion label="Loading the order"`) and admin (`DetailSkeleton label`) twins do announce. | Wrap both in `<LoadingRegion label="Loading the order">` / `"Loading the shipment"`, and extend `e2e/buyer/m4-buyer-qa.spec.ts` to assert `getByRole("status")`. |
| A11Y-02 | should-fix | 2.4.3 Focus Order (2.4.2 / 4.1.3 related) | WF-004/006/007 Request order → WF-020 → WF-021 → WF-022 → WF-023; WF-021 Back guard Discard | `apps/web/src/components/buyer/orders/request-order.ts:56`; `checkout/cart-step.tsx:155`; `checkout/review-step.tsx:107,126`; `checkout/confirm-step.tsx:118`; `checkout/checkout-screen.tsx:47` | Keyboard only, at 375 and 1440: press Enter on "Request order" on a product page, then "Checkout {supplier}", then "Continue to Payment", then "Place Order". After every step, `document.activeElement` is `<body>`. The same happens after Discard Changes in the Back guard. The title does change ("Cart", "Review & Shipping · Checkout", "Payment & Confirm · Checkout", "ORD-… · Order placed"), so Next's route announcer says something. But the next Tab starts again at the skip link, and the step `h1` stays "Checkout". This is the main buyer journey of the milestone. The supplier screens (`useRecordArrival`) and the M3 RFQ wizard already move focus to the heading. | Use `useRecordArrival(headingRef, …)` (or focus the `h1`, `tabIndex={-1}`) on the cart, each checkout step and the confirmation. Name the step in the heading or in a visually hidden part of it (e.g. "Checkout: Review & Shipping"). The buyer order and shipment detail pages should do the same on client navigation. |
| A11Y-03 | should-fix | 2.4.3 Focus Order | WF-069 Operations Actions; WF-098 shipment Actions | `apps/web/src/components/admin/orders/detail-screen.tsx:567-568`; `apps/web/src/components/admin/shipments/detail-screen.tsx:333-336` (and `:349-352` for hold) | As `operations`, on `/admin/orders/ORD-…` (Processing), Put On Hold → reason → Enter. On `/admin/shipments/SHP-…` (Ready), Mark Delivered → evidence + reason → Enter. The dialog closes, the action button is no longer offered, and focus lands on `<body>` (both widths). The toast ("Order put on hold", "Marked delivered") and the status region do announce the result, but the operator's place is lost. The buyer and supplier screens move focus to their notice in the same situation. | After a successful intervention, focus a notice or the status heading (`tabIndex={-1}`), or the first remaining action. Otherwise, focus the Actions heading (`#ops-h`). In `useReturnFocus`, fall back to a supplied element when the trigger has been disconnected. |
| A11Y-04 | nit | Project 44 px rule (2.5.5 AAA); 1.3.1 wording | WF-091 lifecycle count links | `apps/web/src/components/admin/orders/lifecycle-screen.tsx:83-96` | At 375 the count links ("7") are 11×24 px, so a one-digit count is a very small target. Their names read "1 orders, open in the monitor" and "0 orders…" (wrong plural). The name does contain the visible number, so 2.5.3 passes. | Give them `inline-flex min-h-11 min-w-11 items-center justify-end`, or make the whole status row the link. Use the singular for 1. |
| A11Y-05 | nit | Project 44 px rule (2.5.5 AAA; meets 2.5.8) | WF-024 dashboard: "ORD-…" refs (65×20), "View All" (53×20), "All Orders" (66×20), the "1 Draft order in your cart" link (309×20). WF-026 / WF-020 / WF-023: product and supplier links (283×20). WF-050 "SHP-…" link (255×20). WF-051 "ORD-…" link (65×20). WF-069 "Lifecycle Map" (80×16) | `apps/web/src/components/buyer/dashboard/dashboard.tsx`; `buyer/orders/order-ref.tsx`; `buyer/orders/order-detail.tsx`; `supplier/orders/order-detail.tsx`; `supplier/shipments/shipment-dashboard.tsx:173`; `admin/orders/detail-screen.tsx` | At 375 these standalone links are 16–20 px tall. M3 fixed the same pattern with A11Y-07. | Add `max-md:inline-flex max-md:min-h-11 items-center` to standalone record links (e.g. in `OrderRef`). |
| A11Y-06 | nit | 3.3.1 / best practice | WF-095 Confirm Delivery while the photo uploads | `packages/ui/src/components/delivery-confirm-dialog.tsx:124-132` | Pressing the `aria-disabled` Confirm during the upload does nothing audible. The reason is only read on focus, through `aria-describedby`, and shown as a tooltip. This follows the DS `disabledReason` pattern, but `OrderActionDialog` (WF-098) now gives a role=alert message in the same situation, so the two dialogs behave differently. | Optionally show the same alert on press as WF-098 does ("Wait for the photo to finish uploading."), or leave it as the DS pattern. |
| A11Y-07 | nit | 2.4.3 (best practice) | Create Shipment, Report Delay, Mark Shipped, Nudge dialogs; WF-045 drawer | `apps/web/src/components/supplier/orders/order-dialogs.tsx:111`, `supplier/shipments/shipment-dialogs.tsx:237,436,626`, `admin/shipments/detail-screen.tsx:390`, `supplier/inquiries/convert-order-drawer.tsx:257` | These form dialogs open with focus on "Close dialog" / "Close drawer". `ReasonDialog` / `OrderActionDialog` open on the first field. That passes WCAG, but a keyboard user needs one extra Tab, and the order dialogs behave differently from the others. | Pass `initialFocus` to the first field (method / reason combobox, pickup date, first line name). |

**Not findings:**
- The M4 dialogs carry no `aria-modal`. That is the Radix default: the rest of the page is `aria-hidden`/inert, and I verified the focus trap.
- The 20×20 radios and checkboxes on WF-021, WF-022 and the WF-068 "Disputed only" filter are inside the DS 44 px row hit area below `md` (`choice.tsx:73-74`).
- Next's route announcer is a shadow-DOM live region, so my live-region probe did not list it. Title changes on client navigation are announced. A11Y-02 is about focus, not silence.
- The supplier "Start Processing" and "Mark Ready for Shipment" buttons act without a confirm dialog. That is by design (reversible steps), and focus moves to the announced notice afterwards.
- Detail pages have no `h1` while loading. This is acceptable, because the supplier and admin pages expose a labelled status region (the buyer pages are A11Y-01).

A11Y: BLOCKING=0 SHOULD_FIX=3
BLOCKING=0

## Fixes (T4-43)

Frontend fix loop (frontend-engineer). Every touched screen spec ran at all five widths (375, 390, 768, 1280, 1440) in a throwaway worktree on `E2E_PORT=3811` against a throwaway database from `scripts/with-db.mjs` (local cluster, port 54329): 350 of 355 passed on the first run, and the 5 failures were one checkout assertion on the step heading's accessible name (fixed in `0229972`). After that fix, `wf-020-023-checkout` and `wf-026-095-order-detail` re-ran 75 of 75 at every width. Lint and typecheck are clean, and unit tests passed 1529 of 1529.

| ID | Outcome | Commit | Test |
|---|---|---|---|
| A11Y-01 | WF-026 and WF-027 wrap `SkeletonDetailPage` in `LoadingRegion` ("Loading the order", "Loading the shipment"): `role=status`, `aria-busy`. | `f47866b` | `m4-buyer-qa.spec.ts` "each page shows its loading state…" (status text and `aria-busy` on both detail pages) |
| A11Y-02 | The checkout shell moves focus to the step `h1` after every step change: Request order → cart, Checkout, Continue to Payment, and the Back guard's Discard. The heading names the step through hidden text ("Checkout: Review & Shipping", "Checkout: Payment & Confirm"). The confirmation focuses its `h1` once it loads. The buyer order and shipment detail pages focus their heading on arrival (`focusAfter`, which does nothing while focus is on a live control). | `f47866b`, `0229972` | `wf-020-023-checkout.spec.ts` (heading focused and named on review, confirm and confirmation, and after Discard), `wf-026-095-order-detail.spec.ts` (list → detail focuses the `h1`) |
| A11Y-03 | After a successful WF-069 intervention, and after WF-098 Mark Delivered or Put Order On Hold, focus moves to the new status badge once the dialog has closed (`focusAfter`). | `7563cc9` | `wf-069-order-detail.spec.ts` (Put On Hold), `wf-070-098-shipments.spec.ts` (Mark Delivered) |
| A11Y-04 | WF-091 count links are `inline-flex min-h-11 min-w-11`, and the name uses the singular for 1 ("1 order, open in the monitor"). | `8ed63e4` | `wf-068-091-orders.spec.ts` "live counts…" (every count link ≥ 44 × 44 and its name) |
| A11Y-05 | Standalone record links get `max-md:inline-flex max-md:min-h-11` on: the WF-024 refs and View All / All Orders / Track All; the order line product links (`OrderLinesTable`, WF-020/023/026); the WF-026 supplier link; the WF-050 SHP link; the WF-051 ORD link; and the WF-069 Lifecycle Map. | `28c2b7a`, `8ed63e4`, `f47866b`, `7563cc9` | `wf-024-dashboard.spec.ts` and `wf-050-order-detail.spec.ts` (height ≥ 44 at 375 / 390) |
| A11Y-06 | WF-095: Confirm during the photo upload now shows "Wait for the photo to finish uploading." as `role=alert`, the same behaviour as WF-098. Confirm stays focusable and is described by that text while the upload runs. | `f47866b` | `wf-026-095-order-detail.spec.ts` (upload held open, Confirm pressed, alert shown, then gone after the upload) |
| A11Y-07 | Create Shipment (WF-050 and WF-051), Mark Shipped, Report Delay and Nudge open on their first field (`firstField`). The Convert drawer does the same: `Drawer` gains `initialFocus`, and once the prefill renders, focus moves from Close to the first field. | `7563cc9` | `wf-052-shipment-detail.spec.ts` (Mark Shipped, Report Delay), `wf-070-098-shipments.spec.ts` (Nudge), `wf-045-convert-to-order.spec.ts` (drawer) |
