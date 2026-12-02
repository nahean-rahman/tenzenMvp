# M3 UX review

Agent: ux-reviewer (read-only) · Date: 1 Dec 2026 · Branch `m3-quoting` at `f652cde`. Later commits up to `b8b72bf` are security fixes in server services, money and deps. They do not touch the screens reviewed here.

## Method
- I ran the app in a throwaway detached worktree on port 3733 (`APP_ENV=test`, `next start`) against a freshly migrated and seeded throwaway database (`scripts/with-db.mjs`). Port 3100 was not touched and no `.env*` file was read. Afterwards I removed the worktree and confirmed the database was dropped.
- Accounts used:
  - Buyers: Emma (BUY-2001 Owner), Lena (BUY-2001 Viewer), Daniel (BUY-2002), James (BUY-2004), Sophie (BUY-2003), Marco (BUY-2005), Lars (BUY-2006). Kamal was used as supplier-only for the buyer denied state.
  - Suppliers: Rezaul (SUP-1002), Shamim (SUP-1003), Imran (SUP-1005), Tahmina (SUP-1006), Hasina (SUP-1014, unverified/pending), Nabila (SUP-1001 Manager), Rehana (SUP-1001 Finance), Mizanur (SUP-1001 Viewer), Rafiqul (SUP-1015, Not Started).
  - Staff: super.admin (TOTP enrolled via the real endpoints), Tanvir (moderator), Nusrat (finance, denied).
- Captures: 249 full-page route/state captures at 375, 768, 1280 and 1440 (some states at 375 and 1280 only), each with a page-level overflow check. I also ran an orange-button count per page, a scan for lorem, `undefined`, `NaN` and `Invalid Date`, and a scan for non-`24 Nov 2026` date formats.
- Error and loading states were forced by intercepting client `GET /api/v1/**` calls, returning 500 or delaying 4 s.
- End-to-end flows used my own fixtures, never mutating seeded RFQs or quotations. 21 step screenshots:
  1. Emma created RFQ-8830 through all 4 steps, Preview and Submit, and reached the confirmation screen.
  2. Rezaul and Nabila quoted on it via Quote Now (QT-1056, QT-1057).
  3. Emma selected both, compared them and accepted QT-1057 through the confirm dialog. Result: "Order ORD-24020 · Pending Supplier Acceptance" as plain text and QT-1056 Not Selected.
  4. Emma sent INQ-3311 from the Ananta Apparels profile. Rezaul replied and sent QT-1058 from the inquiry. Emma requested a revision from the inquiry thread.
- I compared against the `design/wireframes/WF-*.dc.html` text and button classes, spec 04 §8–10, 05 §7–9, 06 §8, 10 and 02 (orange budget), and CTO decisions D1–D6 (`docs/reviews/M3/scope.md`). Screenshots are kept in the session scratchpad and are not committed.
- Accepted deviations from the T3 tracker evidence are not reported again: no Messages panel, no templates or freight line, no Export, no WF-048 KPI strip or header "New Quotation", no buyer quick replies or thread status stepper, link tabs instead of in-page tabs on WF-067, detail as a page, and cards instead of a table on WF-046.

## Global checks that passed
- No page-level horizontal overflow on any of the 249 captures at any width. Wide content (the WF-018 comparison at 375) scrolls inside its own table only.
- No lorem, `undefined`, `NaN` or `Invalid Date`. Every rendered date reads `5 Dec 2026` or `26 Feb 2027`. The only `mm/dd/yyyy` is the native date-input placeholder (UX-15).
- Tokens only: no hex, `rgb()` or raw Tailwind palette colours in the M3 components or routes.
- Rulings applied:
  - **D1:** a 4-step stepper plus Preview with per-section Edit links and a summary rail.
  - **D2:** accept creates the order in Pending Supplier Acceptance and shows "Order ORD-… · Pending Supplier Acceptance" as text with no link. The same applies on RFQ detail, compare, and the supplier list and view.
  - **D4:** supplier and admin sidebars show no M4/M5 links. The supplier sidebar is Overview / Sell / Company; the admin sidebar is Overview / Trust / Marketplace / Trade.
  - **D5:** the spec tab set on WF-048, with exact row badges (Revised under Submitted).
  - B-23 metrics show "—" with no ratings; labels are "Lowest" and "Fastest" on a blue tint, never orange.
  - WF-019 uses "Inquiries" and "Request order" stays hidden.
- States:
  - **Empty:** "No RFQs yet" with Post an RFQ; "No quotations yet"; compare with no selection.
  - **Loading:** "Loading your RFQs" / "Loading inquiries"; skeletons on lists.
  - **Error:** "We couldn't load your RFQs", "We couldn't load this inquiry", each with Try Again and Contact Support.
  - **Permission denied:** supplier-only user on `/buyer/*`, buyer on `/supplier/*`, Finance on the composer, finance staff on WF-067. Each names the area and offers a safe exit.
  - **Not found:** "RFQ not found", "We couldn't find that RFQ" and "…that quotation", all scoped to the company.
  - **Viewer:** Lena sees no Post an RFQ, no row actions and no compare actions. Mizanur sees no composer.
  - **Success:** "RFQ-8830 is live.", "QT-1056 was submitted.", "Quotation QT-1057 accepted. Order ORD-24020 · Pending Supplier Acceptance. The supplier is asked to accept it by 6 Dec 2026."
- Confirmation dialogs name the object and the consequence, for example "Accept quotation QT-1057 (Rupsha Jute)?" with Supplier, Total and Order status, and [Go Back] [Accept Quotation]. Buttons are verb-first.
- M3 entry points in M2 screens with the switch on:
  - Header "Post RFQ" goes to `/buyer/rfqs/new` for a buyer and to the `/rfq/new` sign-in prompt for a guest. It is hidden for a supplier-only user.
  - Also present: the WF-001 RFQ band, WF-002 "Post RFQ in Jute Bags", the search no-results Post an RFQ, and WF-006/007 Request Quote (opens the inquiry modal, M2 D3).
  - WF-009 Request Quote and the "Request Custom RFQ" card both work.
  - Buyer sidebar Inquiries / RFQs / Quotations, bottom nav slot 3 RFQs, and the footer "Post an RFQ" all render their targets.

## Findings

| ID | Severity | WF-ID | File:line | Expected | Actual |
|---|---|---|---|---|---|
| UX-1 | should-fix | WF-017 | `apps/web/src/components/buyer/rfqs/rfq-detail.tsx:649` | Spec 04 §9 "Supplier responses **table** (supplier, verification, unit price, total, MOQ, lead time, validity, status)". Spec 10: full columns on desktop. | `tableFrom="4xl"` (896 px container), but the main column beside the rail is about 616 px at 1280 and about 726 px at 1440. The responses always render as mobile cards with unit price, total and lead time only. **MOQ and Valid Until (the validity chip) are never visible at any width**. Seven quotes make a page of about 2,200 px at 1440. Fix: `tableFrom="2xl"` or `"3xl"`, or a full-width responses section. |
| UX-2 | should-fix | WF-046 | `packages/ui/src/components/rfq-opportunity-card.tsx:294` | WF-046 draws "Quote Now" as `tz-btn-outline-brand`. Spec 02 orange budget: at most one orange button per view region. | Every card has a solid orange "Quote Now": 4 orange buttons on "All Open" for SUP-1002, and the same for "View Quotation" / "Continue Draft". Fix: outline-brand variant on the card (keep solid on the WF-046 detail page). |
| UX-3 | should-fix | WF-046 (BR-VER-13) | `packages/shared/src/permissions.ts:276`; `apps/web/src/components/supplier/rfqs/rfq-feed.tsx:497` | BR-VER-13 (approved): "Unverified suppliers may view RFQs but must be at least Verified to quote (locked CTA with reason)". DATABASE_SCHEMA seed note: SUP-1014 Tangail sees RFQ-8822 quote-locked. | RFQ_VISIBLE for `all_verified` requires company status `active`. Unverified suppliers are `pending` (Tangail, SUP-1015…1021), so their feed is empty and RFQ-8822 opens "We couldn't find that RFQ". The empty state says "No RFQs match your categories right now", and its "Show All Open RFQs" is also empty. The supplier is never told verification is the reason, and the locked-CTA state cannot be reached with seed data. Fix: let pending suppliers see `all_verified` RFQs with the lock (rule owner to confirm), or at least explain "Complete verification to see and quote on RFQs" with a link to the Verification Center. Correct the seed note. |
| UX-4 | should-fix | WF-046 entry (supplier dashboard WF-035) | `apps/web/src/server/services/supplier-company.ts:1118` | The dashboard KPI "Open RFQ opportunities" matches what WF-046 "Matched to My Categories" lists. | It counts only `rfq_invites`. Rezaul (SUP-1002) sees **0** on the dashboard while his matching feed lists RFQ-8822 with Quote Now, and "All Open" lists 4. The first M3 number a supplier sees contradicts the feed. Fix: count RFQ_VISIBLE ∧ not quoted ∧ matching categories, the same as SRFQ-01 `view=matching`. |
| UX-5 | should-fix | WF-048 | `apps/web/src/components/supplier/quotations/labels.ts:71`; seed `packages/db/seed/trade.ts:76` (QT-1032 and the other order-backing quotations) | Each row shows its source ID and buyer. A missing value shows "—". | QT-1032 (Tahmina, behind ORD-23950) has `source {kind: inquiry, inquiry: null}` and `buyer {kind: inquiry_buyer, inquiryBuyer: null}`. The row reads "Inquiry 300TC Cotton Percale…" with no ID and buyer **"RFQ buyer"**, which is wrong for an inquiry quotation. Fix: link the seed quotations to their inquiry or RFQ (spec 11), and use "—" as the fallback instead of "RFQ buyer". |
| UX-6 | nit | WF-045 | `apps/web/src/components/supplier/inquiries/inquiry-detail.tsx:386` | WF-045: "Attach Quotation" is `tz-btn-secondary`; "Send Reply" is the one primary. | "Send Quotation" (header) and "Send Reply" (composer) are both solid orange on one screen. |
| UX-7 | nit | Shell, WF-046 | `apps/web/src/components/shell/nav-config.ts:145` | The sidebar label matches the page title (WF-044…048: "RFQ Opportunities"). | The supplier sidebar says "RFQ Marketplace"; the page, breadcrumb and wireframe say "RFQ Opportunities". |
| UX-8 | nit | WF-014/015 | `apps/web/src/components/rfq/rfq-create-screen.tsx:679` | The milestone success screen reassures (spec 04 §9 "We've notified 46 matching suppliers."). | With BR-RFQ-19 off (no ancestor matching), a sub-category RFQ such as Garments › Knitwear › Polo Shirts shows "We've notified **0** matching suppliers.", which reads like a failure. Two suppliers then quoted on it. Suggest copy for 0, for example "Suppliers in this category can quote from the RFQ marketplace." |
| UX-9 | nit | WF-018 | `apps/web/src/components/buyer/rfqs/compare.tsx` | Spec 10: mobile compare as swipe cards. 04 §10 allows "a 2-quote compare with horizontal scroll inside the table". | At 375, 3–4 quotes render as one wide table that scrolls inside its card. The second column is cut mid-word with no scroll hint. No page overflow. |
| UX-10 | nit | WF-019, WF-044, WF-048 | inbox tab strips in `components/buyer/inquiries/inquiry-inbox.tsx`, `components/supplier/inquiries/inquiry-inbox.tsx`; `components/supplier/quotations/quotation-list.tsx` | Tabs are fully visible, or the active tab is scrolled into view. | At 1280 the inbox list pane cuts "Awaiting supp…" / "Awaiting reply", and WF-048 cuts the "Withdrawn" count (same class as M2 UX-16). |
| UX-11 | nit | WF-048 | `apps/web/src/components/supplier/quotations/quotation-list.tsx:346` | The validity chip stays on one line. | In the Validity column the chip wraps into a 3-line pill ("Valid until / 15 Jan / 2027 · 46 days left"). |
| UX-12 | nit | WF-047 | `apps/web/src/components/supplier/quotations/quotation-composer.tsx:140` | The source line reads like WF-046 "FOB · Hamburg" (FOB names the port of loading). | "…20,000 pc · FOB Hamburg, Germany · Target $2.60" reads as FOB at the destination. Use "FOB · to Hamburg, Germany". |
| UX-13 | nit | WF-019, WF-017, WF-018 | `apps/web/src/components/buyer/rfqs/quotation-actions.tsx:213` | One label per action (spec 04 §10 "Request changes"). | The button says "Request Changes"; the dialog says "Request a revision of QT-1058…?" with confirm "Request Revision". The RFQ row menu says "Request Revision". |
| UX-14 | nit | WF-067 | `apps/web/src/components/admin/common/ui.tsx:187` | Spec 10 not-found and permission states offer a safe exit. | `/admin/rfqs/RFQ-9999` says "We couldn't find this record" with only an orange "Try Again". Add "Back to RFQs". |
| UX-15 | nit | WF-046, WF-047 | native `<input type="date">` in `rfq-feed.tsx` filters and the composer "Quote valid until" | Dates as `24 Nov 2026` (CLAUDE.md). | The empty native date inputs show the browser-locale `mm/dd/yyyy` placeholder. Selected values are echoed correctly in the hint ("15 Dec 2026 if you submit today"). |
| UX-16 | nit | WF-017 | `apps/web/src/components/buyer/rfqs/rfq-detail.tsx` (timeline) | WF-017 and 04 §9 show the whole status timeline (Draft → Published → Quotes Received → Shortlisted → Awarded → Closed) with the current step marked. | Only past events are listed (RFQ-8821: Published, Shortlisted). The buyer can't see what comes next. |

## Per-screen summary
- **WF-014/015 RFQ create (D1):** matches.
  - Covered: 4 steps plus Preview with Edit links, summary rail, autosave ("Saved · 12:01", the draft id appears after step 1), blur-first validation with an error summary, and the guest `/rfq/new` sign-in prompt.
  - `?supplier=` pre-invite and `?draft=` resume work. The flow ends at the confirmation screen, and the screen has one orange button.
  - Findings: UX-8.
- **WF-016 My RFQs:** spec tabs with counts, table at ≥ 768 and cards at 375, empty / error / loading / viewer / denied states. Matches the D-ruling (own list, not a public feed).
- **WF-017 RFQ detail:** header actions (Edit, Extend, Cancel, Close by status), requirements, summary rail, select 2–4 then Compare, row menu (Shortlist / Request Revision / Reject / Accept), D2 order text on awarded RFQs, draft view with Continue Draft. Findings: UX-1, UX-16, UX-13.
- **WF-018 Compare:** all 04 §10 rows, Lowest/Fastest tint, per-column actions (one orange Accept per column, as 04 §10), accept dialog. After accept the columns show "No actions available" and the order text. Findings: UX-9.
- **WF-019 Inquiries (buyer):** split view; quotation card with Request Changes and Accept; Request Quotation, Convert to RFQ, ⋯; read receipts; context panels. The list is empty when a user has none (Daniel is not empty: he owns INQ-3310). Findings: UX-10, UX-13.
- **`/buyer/quotations` (spec-only):** table and cards with status, validity and source links. Matches.
- **WF-044 Supplier inquiries:** tabs, assignee filter, "Reply overdue" and unread badges, 24 h copy. Findings: UX-10.
- **WF-045 Supplier inquiry detail:** "Received 5 days ago. The 24 h reply window has passed…"; Reply and Internal Note toggle; Assignment; buyer card with "Email verified" and no contact; Send Quotation goes to the composer prefilled from the inquiry; Close Inquiry. Viewer is read-only. Findings: UX-6.
- **WF-046 RFQ Opportunities:** Matched / All Open, filters, Saved tab, Not Interested, Quote Now goes to the composer, detail page, error and loading states. Findings: UX-2, UX-3, UX-4, UX-7, UX-15.
- **WF-047 Composer:** RFQ and inquiry sources, auto total, 14-day validity hint, draft autosave, Submit. No-source page ("Choose what to quote"), locked/not-visible RFQ, and Finance denied. Findings: UX-12, UX-15.
- **WF-048 Quotations:** D5 tabs; Revised v2 with a field-level diff from v1 and the revision request; Withdraw; accepted rows with D2 text. Findings: UX-5, UX-10, UX-11.
- **WF-067 Trade monitoring:** three lists with filters (status, signal, category, countries, age, visibility, assignee, flagged), signals ("0 quotes after 72h", "Unanswered > 48h", "Flagged"). Detail has Parties, read-only Messages, Case assign, Flags with Clear Flag, Staff notes, and Suspend Buyer as a link. Moderator, finance-denied, error and loading states work. Findings: UX-14.
- **M2 entry points:** all present and resolving (see Global checks). Findings: UX-4.

UX: BLOCKING=0 SHOULD_FIX=5
BLOCKING=0

## Fixes (T3-37)
Frontend engineer (with the small backend changes UX-4 needed), branch `m3-quoting`. The count lines above are the reviewer's and are unchanged.

| Finding | Commit | Fix |
|---|---|---|
| UX-1 | `657c9a7`, `b831ddb` | WF-017: the Supplier Responses card spans both grid columns under the requirements and the rail, and the table shows from a 768 px container (cards below). Unit price and total share one "Unit / Total" column (total below), and the Shortlisted chip sits under the status badge. From 1280 px every spec 04 §9 column is visible, incl. MOQ and Valid Until, with no sideways scroll (measured 924/924 px at 1280 on RFQ-8821). The cards now show price, MOQ and lead time. DOM order (requirements, responses, rail) keeps the narrow reading and focus order. e2e `@WF-017 seeded RFQ-8821` asserts the columns at ≥ 1280 px and cards below. |
| UX-2 | `bc4820c` | `RfqOpportunityCard`: Quote Now (and the locked Quote Now) use `outline-brand`, View Quotation / Continue Draft use `secondary` (WF-046 `tz-btn-secondary` "View Quote"). The supplier RFQ detail keeps its solid Submit. Unit test in `m3b-components.test.ts`. |
| UX-3 | `217649b` | **Ambiguous rule, logged as B-81.** BR-VER-13 / 05 §8 say Unverified suppliers view RFQs, but RFQ_VISIBLE (ROLES "Ownership rules") shows `all_verified` RFQs to `active` companies only, and a company becomes `active` only when verification is approved (`verification-review.ts`). So an Unverified company is `pending`, except after a manual downgrade (B-61). `pending` also covers registration in progress and rejected cases, and no source says which of those may browse. The T3-08 tests encode the ROLES reading on purpose (`permissions.test.ts`: pending does not see `all_verified`). The predicate is unchanged. B-81 proposes a default behind `FF_UNVERIFIED_RFQ_VIEW` (off). The WF-046 feed and the RFQ detail of a `pending` company now say "Your company isn't verified yet" and link to the Verification Center. The DATABASE_SCHEMA seed note is corrected. e2e `@WF-046 a pending (not yet verified) company is told why…`. |
| UX-4 | `c861cbc` | SUP-05 `openMatchingRfqs` counts what SRFQ-01 `view=matching` lists. The feed's clauses (trade-access `rfqVisibleWhere`, open before the deadline, not hidden, `rfq-matching`) are one `feedWhere()` in `supplier-rfqs.ts`, used by the list and the KPI. A role without `supplier.rfqs.view` gets 0. The label is spec 05 §3 "Open RFQs matching you". API test in `supplier-rfqs.api.test.ts` ("SUP-05 dashboard KPI…"). |
| UX-5 | `fb6cec1` | `rfq_id` and `inquiry_id` are both nullable (spec 09) with ON DELETE SET NULL, so a quotation with no source is valid data. The list, view and composer show "—" for the source and the buyer, and never "Inquiry" without an id or "RFQ buyer". The seed is unchanged because spec 11 has no inquiries behind those orders. Unit test `quotations/labels.test.ts`. |
| UX-6 | `bc4820c` | WF-045 Send Quotation is `secondary` (wireframe `tz-btn-secondary`), so Send Reply is the screen's one orange button. |
| UX-7 | `217649b` | Spec 03 IA and 05 §8 say "RFQ Marketplace" (the sidebar label). The page title, h1, breadcrumbs and back links now use it, and the two e2e heading assertions change by design. |
| UX-8 | — | Not changed. Spec 04 §9 gives copy only for a positive count ("We've notified 46 matching suppliers."), and there is no spec copy for 0. |
