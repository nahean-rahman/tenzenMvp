# M1 UX review (ux-reviewer)

Scope: the 27 M1 screens in `docs/reviews/M1/scope.md` §1, checked against `design/wireframes/WF-*.dc.html`, spec 02, 08, 10 and 13, and `docs/DECISIONS.md`. Saved by the CTO from the reviewer's read-only output.

**Excluded as instructed** (fixed elsewhere):
- the WF-042 image-reference step and import warnings (QA S1/S2)
- the WF-039 comment labels (QA S3)
- non-public images (reviewer R2)

**Method:**
- HEAD `304486b` ran in a throwaway worktree on a fresh seeded database.
- Signed in as the seeded supplier owner, and as Super Admin and Verification staff with 2FA.
- Took full-page screenshots at 375, 768 and 1280 of every M1 route, and rendered the wireframes (structure and copy only).

**Global checks that passed:**
- Every route returns 200 for its role, with no horizontal scroll at 375, 768 or 1280.
- Status labels come from one map that matches spec 08.
- No placeholder text; dates show as `24 Nov 2026`.
- Primary buttons use the ink-on-orange variant.
- Empty, error and denied states exist in every module.

## Findings

| ID | Severity | WF-ID | Route | Problem | Expected | Fix |
|---|---|---|---|---|---|---|
| UX-1 | **blocking** | WF-038 | `/supplier/products` | At 375 a Rejected product's mobile card puts the rejection reason beside the title. The name gets about 1 character of width and renders one letter per line, so the card is about 900 px tall. | Readable at 375 (spec 10, spec 13 Definition of Done). | Badge and reason on their own row under the title; title `min-w-0 flex-1`; clamp the reason to 2 lines. Test at 375 that the title is at least 120 px wide. |
| UX-2 | should-fix | WF-035, 039, 085, 062, 034, 064, 061, 060, 090, 042 | many | `sm:` classes do nothing: `theme.css` defines only md, lg and xl breakpoints. Figure cards and filters stack at desktop. | Spec 02 §6 breakpoints 768 / 1200 / 1440. | Replace `sm:` with `md:`, also in shared `file-upload.tsx` and `buyer-onboarding-form.tsx`. Add a guard against `sm:`. |
| UX-3 | should-fix | WF-061 | `/admin/suppliers` | At 1280 Risk flags, Status and Open are off-screen; the Supplier column wraps to 3–5 lines. | All WF-061 columns visible on desktop. | Merge or narrow columns, give the name a minimum width, make the action column sticky. |
| UX-4 | should-fix | WF-064 | `/admin/moderation/:id` | The Decision select defaults to Approve, so one click publishes, even with a High flag still open. | Separate deliberate actions: Request Changes, Reject Listing, Approve. | Three buttons or radios with no default; warn or confirm on Approve while a flag is open. |
| UX-5 | should-fix | WF-036 | `/supplier/company` | Seeded suppliers show blank required Primary category and Workers fields: the seed uses category slugs and employee ranges outside `EMPLOYEE_RANGES`. | Seed data loads in the screens. | Seed maps slugs to ids and uses valid ranges; add a seed self-check. |
| UX-6 | should-fix | WF-039 | `/supplier/products/:id` | Three orange primary buttons in one view. "Submit for Review" is offered while images are missing. | One primary per region (spec 02). | One orange "Fix and Resubmit"; others outline; disable Submit with the reason while incomplete. |
| UX-7 | should-fix | WF-062 / WF-086 | `/admin/verification/:caseId` | One long column, with Decision about 2,400 px down. The seeded PDF preview was blank. | Viewer beside the checklist and decision. | Two-pane grid at lg/xl with a sticky right column; show "Preview unavailable, Download" instead of a blank area. |
| UX-8 | nit | WF-038 | `/supplier/products` | At 1280 names wrap to 4 lines, price ranges break, and the table scrolls internally (`max-h-[560px]`). | One-line names and prices. | Minimum width for the name; `whitespace-nowrap` on prices; drop the max height. |
| UX-9 | nit | WF-035 | `/supplier` | "1 quotations", "1 shipments". "All caught up" while required documents are missing. | Correct copy; document tasks shown. | Pluralise; add missing or expiring documents as tasks. |
| UX-10 | nit | WF-034 | `/supplier/verification` | The counts include optional documents. "2 of 3 levels" sits next to a 4-step ladder. "View" has a download icon. The current level is orange. | Required documents only; orange only for actions. | Fix the counts and wording; eye icon; neutral or teal for the current level. |
| UX-11 | nit | WF-085 | `/admin/verification` | "Info requested" vs "Info Requested"; level names inconsistent; orange "Review" on every row. | Spec 08 labels. | Shared labels; outline buttons on rows. |
| UX-12 | nit | WF-036 | `/supplier/company` | No "Preview Public Profile" action. Date inputs show US format above the correct hint. | As in the wireframe. | Add the link (disabled with the reason while pending). |
| UX-13 | nit | WF-037 | `/supplier/settings/team` | Owner not listed first; long emails break mid-word. | Owner first. | Sort; truncate with a tooltip. |
| UX-14 | nit | WF-063 | `/admin/moderation` | Mobile card has no status badge; flag badge reads "None". | Priority and status shown. | Add the status; hide a zero flag count. |
| UX-15 | nit | WF-039 / WF-043 | detail / appeal | History order differs between the two screens. | Consistent order. | Newest first on both. |
| UX-16 | nit | WF-059 | `/admin/users` | Staff 2FA shows "Off"; no display IDs. | 2FA mandatory; ID under the name. | Show "Not enrolled" in warning tone; add the ID line (B-33). |
| UX-17 | nit | WF-062 | `/admin/verification/:caseId` | The route doesn't accept a `VC-…` display ID. | Consistent display-ID URLs. | Accept the display ID or redirect to the UUID URL. |
| UX-18 | nit | WF-062 | `/admin/verification/:caseId` | "Audit Trail", "Full Review" and "Queue Detail" are nouns. | Verb-first buttons. | "View Audit Trail", "Open Full Review", "Open Queue Detail". |
| UX-19 | nit | WF-087 | `/supplier/verification/resubmit` | The empty state still shows "Fix the items below". | Subtitle matches the state. | Hide or change the subtitle. |
| UX-20 | nit | WF-064 | `/admin/moderation/:id` | "Mark Actioned" is a bare text button. | Spec 02 variants. | Outline variant. |

**Coverage:**
- Looked at in detail: WF-034, 035, 036, 037, 038, 039, 043, 059, 061, 062, 063, 064, 085 and 087.
- Checked only for heading, status and overflow: WF-040, 041, 042, 060, 065, 066, 088, 089 and 090.
- Registration steps WF-031–033: covered by QA's tests only.

UX: BLOCKING=1 SHOULD_FIX=6

BLOCKING=1

---

## Round 2: M1 UX re-review (ux-reviewer, round 2)

**Scope and method**
- **Build:** `m1-supply` @ `904911a`, which includes `96346e4`, `267d26c`, `60f6810`, `16cce9e` and `29056be`. The branch moved on to `f34628f` during the review; anything after `904911a` was not reviewed.
- **Environment:** a throwaway detached worktree on port 3511 with a fresh seeded database (`scripts/with-db.mjs`). The worktree, server and database have all been removed.
- **Accounts:**
  - Seeded supplier owners: SUP-1001, plus the resubmitted, rejected and submitted owners.
  - Fresh 2FA-enrolled staff: Super Admin and Moderator.
  - A fresh account that went through WF-031–033 step by step (empty, errors, filled, invite, submit).
  - A fresh verified supplier for the WF-042 image and warnings journey.
  - A fresh pending product with uploaded images. The moderator requested changes with a field comment, to check WF-039 labels and the WF-039/064 images.
- **Screenshots** (375, 768 and 1280, full page plus a few viewport shots): `/private/tmp/claude-501/-Users-shishirmacmini-tenzenMvp/8be65a14-b90e-4b29-9c60-2b298c09a02d/scratchpad/ux-shots-2/` (file names `WF-xxx-<state>-<width>.png`).
- **Overflow check:** no page-level horizontal overflow on any route at any width.

## Original findings

| ID | Status | Evidence / note |
|---|---|---|
| UX-1 | **Fixed** | `WF-038-products-375.png`: the badge and the clamped reason sit under the title, and the title uses the full card width. |
| UX-2 | **Fixed, with a regression** | No `sm:` left in `apps/web/src` or `packages/ui/src`, and the eslint guard is in place. Grids now go to 2 columns at desktop (WF-035 KPIs, WF-031–033 forms, WF-036). But `md:` multi-column filter rows now apply at 768, where the console content area is only about 450–510 px wide. See UX-21. |
| UX-3 | **Fixed at 1280** | `WF-061-suppliers-1280.png`: every column and the Open button are visible, and Status / Risk is merged. 768 is still broken: see UX-22. |
| UX-4 | **Fixed** | Radio group with nothing preselected. The button label follows the choice ("Request Changes"). |
| UX-5 | **Fixed** | WF-036 shows Primary category "Jute Products" and Workers "501 to 1,000 employees". The seed repair reports 0 rows to fix. |
| UX-6 | **Fixed** | One orange button. "Submit for Review" is disabled with the reason "Complete before submitting: Product images." |
| UX-7 | **Partially fixed** | There are two panes at 1280 and a "Preview unavailable / Download …" fallback. The Decision panel is now hidden: see UX-23. |
| UX-8 | **Partially fixed** | No nested scroll box and prices stay on one line. At 1280 the status badges and the rejection reason are now cut off: see UX-24. |
| UX-9 | **Fixed** (expiring-document tasks left as decided) | "1 quotation", "1 shipment". "Provide 2 required verification documents" appears as a task. |
| UX-10 | **Fixed** | "3 of 5 required documents approved · 2 need action", "Level 3 of 4", eye icon, teal current level. |
| UX-11 | **Fixed** | "Info Requested" everywhere, and outline "Review" buttons on rows. |
| UX-12 | **Fixed** (native date format left as decided) | "Preview Public Profile" is disabled and shows its reason. |
| UX-13 | **Fixed on WF-037** | Owner is listed first and emails no longer break. The same mid-word email break still appears on WF-059 and on the WF-033 team panel: see UX-29. |
| UX-14 | **Fixed** | Status badge on the cards and no "None" badge. Small leftover in UX-32. |
| UX-15 | **Fixed (code only)** | WF-043 lists newest first (`current: i === 0`). Not screenshotted, because `FF_MODERATION_APPEALS` is off in this build and the appeal link doesn't render. |
| UX-16 | **Fixed, apart from B-33 (skipped by decision)** | Staff without 2FA show "Not enrolled" in the warning tone. The ID line (B-33) was skipped as decided. |
| UX-17 | **Skipped by decision** | — |
| UX-18 | **Fixed** | "View Audit Trail" and "Open Full Review" on WF-062. The same noun problem exists on WF-085: see UX-30. |
| UX-19 | **Fixed** | The empty state's subtitle reads "Documents the verification team asks you to fix appear here." |
| UX-20 | **Fixed** | "Mark Actioned" uses the outline variant. |

**Fixes excluded from the first review, now checked**
- **QA S1, WF-042 image references:** fixed. Upload, the reference list, the "Images cell for one row" field, Copy All and Clear all work at 375, 768 and 1280 (`WF-042-import-3refs-*.png`).
- **QA S2, warnings and product names:** fixed. "1 warning · `colour_notes` · Unknown column; it was ignored." appears, and error rows show the product name (`WF-042-import-report-*.png`).
- **QA S3, WF-039 comment labels:** fixed. It reads "**Description:** Add the fabric weight…" (`WF-039-field-comments-*.png`).
- **R2, images of pending products:** fixed for uploaded images. They render on WF-039 and WF-064 (`WF-039-pending-uploaded-*`, `WF-064-pending-uploaded-*`). Seeded products still show none: see UX-25.

## New findings

| ID | Severity | WF-ID | Route | Problem | Fix |
|---|---|---|---|---|---|
| UX-21 | **blocking** | WF-038, 059, 061, 037 (also WF-042) | `/supplier/products`, `/admin/users`, `/admin/suppliers`, `/supplier/settings/team` (also `/supplier/products/import`) | **At 768**, multi-column `md:` filter and form rows are wider than the space beside the sidebar. **WF-038:** `md:grid-cols-[minmax(0,1fr)_220px_200px]` leaves the search track about 0 px wide. The 316 px input is covered by the category select, so you can't see what you type (`WF-038-products-768.png`). **WF-059:** the search box shows "Sea". **WF-061:** it shows "Search supp". **WF-037:** the Invite form's Work email input is about 30 px wide, with its label split over three lines (`WF-037-team-viewport-768.png`). **WF-042:** "Clear List for the Next Product" runs past the card edge. WF-038 and WF-061 already had this at `304486b`; I missed it in round 1. It breaks the 375–1440 responsive requirement on core list screens. | Switch these filter and invite rows to multi-column at `lg:`, not `md:`, or use container queries on the main column. Alternatively, collapse the console sidebar to a rail at 768–1199. Add an e2e check at 768 that each search input is at least 200 px wide and not covered by another element (`elementFromPoint`). |
| UX-22 | should-fix | WF-038, 059, 061, 042, 037 | same | At 768 the table view replaces cards, but the content area is about 450 px. Status, Level, Price and 2FA end up behind horizontal scrolling inside the table. On WF-038 and WF-061 the sticky action column also cuts product and supplier names mid-word. The WF-042 error table is clipped at 375 and 768 ("Iss…", "Co…"). The WF-037 permissions table hides the Logistics, Finance and Viewer columns. | Keep the card layout until `lg` whenever the console sidebar is open, or decide the breakpoint from container width. Show WF-042 error rows as cards below `lg`. |
| UX-23 | should-fix | WF-062 / WF-086 | `/admin/verification/:caseId` | At 1280×900 the right column is sticky and scrolls internally (`overflow:auto`, 804 px tall). "Start Review", the primary action, sits at y=1413 below the Checklist with no scroll cue (`WF-062-case-viewport-scrolled-1280.png`). Meanwhile "Approve Document / Reject with Reason / Request Information" are shown disabled without explaining that the review must be started first. | Put the Decision panel first in the sticky column, or don't make the column scroll and let the checklist scroll instead. Give the disabled document actions the reason "Start the review to decide documents". |
| UX-24 | should-fix | WF-038 | `/supplier/products` | At 1280 the Status column cuts off its badges ("Pending Revie", "Changes Requ") and the rejection reason ("Brand or intellectu…"). Names and categories still wrap to 2 lines ("Hessian Garden Sack 50 / L"). | Give Status a minimum width or `whitespace-nowrap` on the badge. Clamp the reason to 2 lines with a tooltip. Narrow the Category column so the name has room. |
| UX-25 | should-fix | WF-039, WF-064, WF-038 | `/supplier/products/:id`, `/admin/moderation/:id` | Seeded product images are samples with no file object (`file_object_id` null, `is_sample` true), and `products.ts:135` drops them. Every seeded product shows "No images". Pending and approved products even say "No images yet. Add at least 3 before submitting." (`WF-039-detail-pending_review-1280.png`). The moderator reviewing PRD-6304, rejected for an IP concern "in the images", sees none (`WF-064-mod-0-1280.png`). Each seeded product also has only 2 image rows, below the 3-image rule. | Either render sample images (marked as samples) in the supplier and moderation responses, or seed 3 real uploaded images per non-draft product. Make the empty-images copy depend on state: show the "Add at least 3" hint only on Draft and Changes Requested. |
| UX-26 | should-fix | WF-090 | `/admin/settings/verification` | Every seeded rule's Condition reads "Text contains" with no terms, including "Product price far below category median" and "Response rate below 80%". The seed stores `conditions: {any:[{field, op, list}]}`, but `conditionText()` expects `matchType` and `config`. One seeded description shows an internal flag name to staff: "Warn sender needs FF_FLAG_RULE_EXTRAS." | Seed rules in the shape the UI and API use (`keyword_any`, `numeric_range` and so on, with real values). Rewrite the description without the flag name. Add a seed self-check that every rule renders a non-empty condition. |
| UX-27 | nit | WF-042 | `/supplier/products/import` | The "Upload product images" card comes after the CSV upload and the validation results, and the stepper (Template → CSV → Validate → Import) leaves out the image step, although images must come first. Each image appears twice: once in the upload list and once in the reference list. At 375 the filename breaks as "products. / csv". | Move the image card above the CSV upload and add it to the stepper. Merge the two image lists. |
| UX-28 | nit | WF-031 | `/onboarding/supplier` step 1 | The error summary lists "Business type" before "Legal company name", which is not the form's order. The Mobile placeholder "+880 1711 223344" looks like a value sitting next to the error "Enter a mobile number starting with +880." | Order summary items by the form's order. Prefix the placeholder with "e.g." (as Designation does), or make "+880" a fixed prefix in the field. |
| UX-29 | nit | WF-032/033, WF-059 | registration, `/admin/users` | **Checklist rows:** after an upload, the toggle reads "Close" with an upload icon. **Registration team panel:** puts "Invited" in the Name column, and emails break mid-word ("…174@e / xample.test"). **WF-059:** also breaks emails mid-word at all widths. | Use "Hide Upload" with an X or chevron icon. Apply the UX-13 ellipsis + `title` treatment to WF-059 and the team panel. |
| UX-30 | nit | WF-085 | `/admin/verification` | The header buttons "Criteria" and "Audit Trail" are nouns. | "View Criteria", "View Audit Trail". |
| UX-31 | nit | WF-061, WF-034, WF-039, WF-031–033 | several | Orange is used where nothing is an action: the "Audited Factory" level badge, the timeline "CURRENT" marker, and the registration progress bar. | Use teal or neutral tokens (spec 02 orange budget). |
| UX-32 | nit | WF-063 | `/admin/moderation` (375) | Cards with no flags still show an empty "Flags" row. | Hide the row when the count is 0. |
| UX-33 | nit | WF-035 / WF-034 | `/supplier` | SUP-1001 shows "Verified Exporter (ERC) · Approved", yet also "Provide 2 required verification documents" (Ownership proof, Factory evidence). The seed contradicts its own level. | Seed those documents as approved for SUP-1001, or seed it at a lower level. |

**Checked with no new issues:**
- WF-031–033 at 375, 768 and 1280. Errors, filled states, document upload, invite and the success state ("Welcome, … · Submitted for review") all render, and step 3 has one orange button.
- WF-036, WF-040, WF-041, WF-087 (all four supplier states), WF-088, WF-089, WF-065 and WF-066.
- No placeholder text anywhere, and dates show as `30 Nov 2026`.

UX: BLOCKING=1 SHOULD_FIX=5

BLOCKING=1

---

## Round 3 (ux-reviewer)

The round-2 blocker (UX-21) is fixed, and so are all five round-2 should-fix items. The container-query change broke nothing at 768, and dialogs and drawers still work. One new should-fix remains: at 1280 and 1440, four console tables are wider than the space they get, so row actions or status badges are hidden behind horizontal scrolling inside the table.

**Scope and method**
- **Build:** `m1-supply` @ `cc61c41`. It ran in a throwaway detached worktree on port 3613 with a fresh seeded database (`scripts/with-db.mjs`) and `APP_BASE_URL` pointed at that server. The `3100` references were patched only inside the worktree. The worktree, server and database have all been removed. The main tree had moved to `0bbb7d7` by the end of the review; nothing after `cc61c41` was reviewed.
- **Accounts:**
  - Seeded supplier owner SUP-1001, plus the resubmitted, rejected and submitted supplier owners.
  - Fresh 2FA-enrolled Super Admin and Moderator.
  - A fresh account that went through WF-031–033 step by step.
  - A fresh verified supplier for the WF-042 image and CSV journey.
- **Widths:** full-page and viewport screenshots of every M1 route at 375, 768, 1280 and 1440, plus 5 dialogs and drawers. A per-page probe also checked page overflow, narrow inputs, covered inputs, cut-off text, scroll boxes inside the page, primary-button count and placeholder text.
- **Screenshots:** `/private/tmp/claude-501/-Users-shishirmacmini-tenzenMvp/8be65a14-b90e-4b29-9c60-2b298c09a02d/scratchpad/ux-shots-3/` (247 files, named `WF-xxx-<state>-<width>.png`, `DLG-…`, `DRW-…`).

## Round-2 findings

| ID | Status | Evidence / note |
|---|---|---|
| UX-21 (blocking) | **Fixed** | Main content is 448 px at 768. Filter and invite rows stack, and search inputs are full width and not covered on WF-038, 059, 061 and 037 (`WF-038-products-viewport-768.png`, `WF-037-team-768.png`, `WF-061-suppliers-viewport-768.png`). On WF-042, "Clear List for the Next Product" stays inside the card. |
| UX-22 | **Fixed at 768. At 1280 and 1440, see UX-34** | At 768 the cards stay (WF-038, 059, 061, 063, 066, 085, 088, 090). WF-042 error rows show as cards below the table width, and the WF-037 permissions table stacks at 768 and shows all 6 roles at 1280. |
| UX-23 | **Fixed** | At 1280 the Decision panel with "Start Review" sits at the top of the sticky column, above the fold (`WF-062-case-viewport-1280.png`). The disabled document actions now say "Start the review to decide documents." Small leftover at 768 in UX-36. |
| UX-24 | **Fixed** | At 1280 and 1440 the badges are whole, "Updated" sits under the name, and the rejection reason is clamped to 2 lines (`WF-038-products-viewport-1280.png`). |
| UX-25 | **Fixed** | Seeded products have 3 images, which render on WF-038, 039 and 064 (`WF-064-mod-0-1280.png`, `WF-039-detail-pending_review-768.png`). The "Add at least 3" hint now shows only on draft, changes-requested and rejected products. Small seed leftover in UX-35. |
| UX-26 | **Fixed** | Conditions read as real rules, for example `Text contains "brand print", "logo print", "club crest" +2` and `Price Min between 0 and 0.4`. No flag names show to staff (`WF-090-flag-rules-1280.png`). |
| UX-27 | **Fixed** (partly, as decided) | The image card comes before the CSV upload. The stepper reads Template → Upload Images → Upload CSV → Validate → Import. There is one merged upload list, each item with its reference (`WF-042-import-report-768.png`). |
| UX-28 | **Fixed** | The error summary follows the form's order (Legal company name, Business type, …), and the placeholder reads "e.g. +880 1711 223344" (`WF-031-step1-errors-1280.png`). |
| UX-29 | **Fixed** | The checklist toggle reads "Hide Upload" with an X. The team panel shows the invited email whole with an "Invitation Pending" badge. WF-059 emails are ellipsised and no longer break mid-word. |
| UX-30 | **Fixed** | The header buttons read "View Criteria" and "View Audit Trail". |
| UX-31 | **Decided** (kept per spec 02) | The orange "Audited Factory" badge and the orange registration progress bar are kept. The timeline "CURRENT" pill is now teal; its marker dot is still orange, which falls under the same decision. |
| UX-32 | **Fixed** | Cards without flags no longer show a Flags row (`WF-063-moderation-768.png`). The 24 h target badge also shows on the cards ("Over 24h target"). |
| UX-33 | **Fixed** | SUP-1001 shows "Verified Exporter (ERC) · Approved", 100% of documents provided, and "You're all caught up" (`WF-035-dashboard-1440.png`). |

## Regression sweep after the container-query change (768 and 1440)
- **No page-level horizontal overflow** on any M1 route at any of the four widths.
- **Main content width:** 448 px at 768, 960 px at 1280, 1120 px at 1440.
- **Screens checked with no new issues:**
  - Supplier side: WF-031–033, 034 (all 4 supplier states), 035, 036, 037, 039 (all 6 product statuses), 040, 041, 042, 087 and 089.
  - Admin side: WF-060, 062, 063, 064, 065, 066, 086, 088 and 090 (at 1440).
  - At 768 these screens drop to one column, as intended. Forms show their actions stacked full width, which is acceptable.
- **Dialogs and drawers** still use viewport classes. They render centred over the whole viewport with no clipping:
  - WF-059 Invite Staff, WF-066 Add Mapping, WF-038 Archive and WF-037 Remove are 640 px or 480 px wide.
  - The WF-061 supplier drawer is 640 px wide and anchored to the right edge.
  - Radix dialogs, selects and tooltips render outside `<main>`. So the layout containment that `@container` adds to `<main>` does not trap their fixed positioning or stacking.
- **Copy and colour:** no placeholder text anywhere, dates show as `30 Nov 2026`, button labels are verb-first, and there is one orange primary per region.

## New findings

| ID | Severity | WF-ID | Route | Problem | Fix |
|---|---|---|---|---|---|
| UX-34 | should-fix | WF-085, WF-061, WF-059, WF-090 | `/admin/verification`, `/admin/suppliers`, `/admin/users`, `/admin/settings/verification` | Tables in table view are wider than their box, so they scroll horizontally inside the table and hide things at the edge. **WF-085 at 1440:** the queue sits beside the 340 px "Queue Overview" column, so the table is 919 px wide in a 704 px box. Assignee and the row's "Review" button are off-screen, and supplier names wrap one word per line ("Surma / Tea / Exports / Ltd.") (`WF-085-verification-1440.png`). **WF-061 at 1440:** the 260 px filter rail leaves 834 px for a 951 px table, and the sticky "Open" column covers Status / Risk. The header reads "Sta", and badges show as bare dots, including "2 risk flags" on SUP-1014 (`WF-061-suppliers-1440.png`). 1280 is fine on both screens. **WF-059 at 1280:** the table is 987 px in a 958 px box, so the row "⋮" menu is cut at the right edge. The row without a menu has its "View" button shifted and cut, and organisation names wrap to 3–4 lines (`WF-059-users-1280.png`). **WF-090 at 1280:** the table is 976 px in a 958 px box, so "Delete" sits at the edge, and the Rule column is about 80 px wide, with descriptions running to about 14 lines (`WF-090-flag-rules-1280.png`). This 1440 layout matches the old `xl:` one, so it predates this change, but it fails the 375–1440 requirement. | **WF-085:** keep the queue full width until about 1200 px of content, or set `tableFrom="5xl"` so the queue shows cards in the narrow column, and give Supplier a minimum width. **WF-061:** put the filter rail beside the table only from about 1200 px of content, or keep the filter bar above the table at 1440 too. **WF-059 and WF-090:** hide a lower-value column by default (Organisation, or Hits (30d)), clamp the rule description to 2 lines, and give the name and rule columns a minimum width. Add the round-2 768 e2e checks at 1280 and 1440: the table box `scrollWidth` must not exceed `clientWidth`, and the last action must be inside the box. |
| UX-35 | nit | WF-039, WF-064, WF-038 | product detail and moderation | The seeded placeholder images are cut at both edges ("AMPLE IMAGE 1/"). The label is 16 characters × 6 px × scale (`min/90`), which is wider than the 800 px image. | In `packages/db/seed/product-images.ts`, size the scale from the text width, for example `floor((width - 48) / (text.length * 6))`. |
| UX-36 | nit | WF-062 / WF-086 | `/admin/verification/:caseId` (768) | In one column the Decision panel ("Start Review") comes after the document viewer, its controls and the document actions, about 2,100 px down. The summary list is also one column, 8 rows long (`WF-062-case-768.png`). | Below `@3xl`, put the Decision card first (use CSS `order`). Let the summary list go to 2 columns from about `@md`. |
| UX-37 | nit | WF-065 | `/admin/categories` | Every top-level category shows "0 products", while its children have products. For example, Garments & Textiles shows 0 while Knitwear shows 2 and Denim shows 1 (`WF-065-categories-1440.png`). | Show the total including sub-categories, or label it "0 direct products". |
| UX-38 | nit | WF-086 | `/admin/verification/:caseId/review` (375, 768) | The "Data match" table scrolls horizontally inside the card (480 px of content in a 398 px box at 768). | Stack it into label/value rows when narrow, like the WF-042 error table. |

## Coverage
- **Looked at in detail:** WF-031, 033, 035, 037, 038, 039, 040, 042, 059, 061, 062, 063, 064, 065, 066, 085 and 090.
- **Checked by the probe and a skim of the screenshots:** WF-032, 034, 036, 041, 060, 086, 087, 088 and 089.
- **WF-043:** not rendered, because `FF_MODERATION_APPEALS` is off in this build.

UX: BLOCKING=0 SHOULD_FIX=1

BLOCKING=0
