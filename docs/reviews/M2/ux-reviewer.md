# M2 UX review

Agent: ux-reviewer (read-only) · Date: 30 Nov 2026 · Branch `m2-discovery` at `58bfe5b` (later commits up to `5ef8514` touch only e2e tests and the CSP nonce, not the UI).

## Method
- App run in a throwaway detached worktree on port 3517 (`APP_ENV=test`) against a fresh seeded throwaway database (`scripts/with-db.mjs`). Port 3100 untouched, no `.env*` read. Worktree removed and database dropped afterwards.
- Accounts: guest; Emma (buyer Owner); Jonas (buyer Manager); Daniel (buyer with nothing saved); James (owns TKT-8821); Kamal (supplier-only, denied state).
- Every in-scope route captured full-page at 375, 768, 1280 and 1440 with a page-level overflow check. Driven interactions: WF-113 overlay (Ctrl+K and mobile icon, results and no results), WF-003 filter sheet at 375, inquiry modal (guest prompt, signed-in form, successful send creating INQ-3307).
- Wireframes rendered from `design/wireframes/` and compared on structure and copy. Screenshots were kept in the session scratchpad (not committed).

## Global checks that passed
- No page-level horizontal overflow on any of the 47 route/state captures at any width.
- Rulings applied: D-01 (no cart / Buy Now; Request order behind the M4 switch); D2/D3 (RFQ CTAs hidden; PDP sticky bar [Save][Send Inquiry], one orange button); D-06 "Packaging & Shipping" tab; D-18/D-19 labelled contact placeholders and DRAFT labels, no map; D-23 computed copyright year; B-23 metrics "—", no ratings; BR-VER-15 Tangail not listed, grey notice on its profile.
- States: empty (WF-012, WF-013, tickets, search no-results and filtered-zero); product and supplier 404 with search box; permission denied for a supplier-only user on `/buyer/saved` with "Set Up a Buyer Account"; guest redirected to sign-in on `/buyer/*`; view-only Manager on Company and Team; inquiry success "Inquiry INQ-3307 sent to Rupsha Jute"; guest sign-in prompt returns to the form; "We couldn't load…" error with retry on every public data page.
- Copy: no lorem; dates as `29 Nov 2026`. Tokens: M2 UI colours from tokens (`slate-teal-700` allowed by D-16); hex only in the OG image route and email templates.

## Findings

| ID | Severity | WF-ID | File:line | Expected | Actual |
|---|---|---|---|---|---|
| UX-1 | should-fix | WF-001, 002, 003 (suppliers), 008, 011, 012 (suppliers tab) | `packages/ui/src/components/discovery-cards.tsx:585` | Supplier logo avatar overlaps the cover, fully visible. | The cover is `relative`, the avatar span is not, so the cover paints over the top half of every logo. Fix: `relative` (or `z-10`) on the avatar span. |
| UX-2 | should-fix | WF-001, 003, 004, 010, 012, recent (ProductCard at 375) | `packages/ui/src/components/discovery-cards.tsx:286` | Verification badge readable at 375 (BR-VER-14; spec 10). | In the 2-column grid at 375 the badge row (`pr-14`, inside `overflow-hidden`) cuts "Verified Exporter" to "Verified Expo"; the "Featured" chip wraps onto the placeholder icon. Fix: badges under the image below `@sm`, or wrap/ellipsis with a full `title`. |
| UX-3 | should-fix | WF-001, 008, 011, 002, 012 | `packages/ui/src/components/discovery-cards.tsx:645-648` | Supplier-card "Send Inquiry" as `tz-btn-outline-brand` beside "View Profile" (WF-001/002/008); spec 02 "Orange budget": at most one orange button per view region. | Supplier cards render a solid orange primary: 13 solid orange buttons below the hero on the homepage, 14 on WF-008. Fix: orange-outline variant for the supplier-card inquiry action. |
| UX-4 | should-fix | WF-002 | `apps/web/src/app/(marketplace)/c/[category]/[[...sub]]/page.tsx:450, 563-567` | Category product cards with save heart and inquiry action; supplier cards with "Send Inquiry" + "View Profile" (as on `/search` and home). | Category cards have no save heart and no inquiry action; supplier cards only "View Profile". Fix: wrap in `InquiryProvider`/`SavedItemsProvider` and pass `saveSlot`/`primaryAction` as `search-results.tsx` does. |
| UX-5 | should-fix | WF-009 (unverified) | `apps/web/src/app/(marketplace)/s/[slugId]/page.tsx:278` | BR-VER-14 and spec 02 §10: no badge for Unverified; the grey notice is the only signal (04 §5). | Header shows a neutral "Unverified" badge next to the name. Fix: remove it. |
| UX-6 | should-fix | Shell on every M2 screen (<768) and buyer portal | `apps/web/src/components/shell/nav-config.ts:332-337` (bottom nav), `:72-90` (buyer sidebar), `:447-452` (avatar menu) | D2: "No button links to a page that returns 404"; DoD: every action works. | Bottom nav at 375/768 links RFQs → `/buyer/rfqs`, Orders → `/buyer/orders`; buyer sidebar links Inquiries, RFQs, Quotations, Orders, Shipments, Notifications; avatar menu links Orders and RFQs — all to the in-portal 404. Predates M2 (M0 shell) but now on every M2 screen. Fix: gate behind `FF_RELEASE_M3_QUOTING` / `FF_RELEASE_M4_ORDERS` like header/footer/menu; fill the bottom nav with Saved / Support. |
| UX-7 | should-fix | WF-113 | `apps/web/src/components/shell/search.tsx:576-640` | Typing a query shows WF-113 results (products, suppliers, categories, "See all N", Save this search). | On desktop (≥768) typing in the header search box shows no results; it only submits to `/search`. The overlay opens only via Ctrl/⌘+K, "/" or an empty submit. Fix: open the overlay with the typed text on focus/input, or attach the result panel as a combobox popup. |
| UX-8 | should-fix | WF-013 | `apps/web/src/components/buyer/saved/saved-searches-panel.tsx:611-625`; `apps/web/src/components/discovery/save-search.tsx:109` | WF-013 (D-10) "Saved Filter Sets" with Apply and Rename; spec 10: empty state with one next-step CTA. | No screen creates a filter set (always `kind: "search"`); section permanently empty with no CTA; seed has no filter set. Fix: "Save as filter set (no keyword)" in the save dialog, CTA in the empty state, seed one for Emma. (Same as reviewer R-2.) |
| UX-9 | should-fix | WF-029 (Company) | `packages/db/seed/identity.ts:148`; `apps/web/src/components/buyer/company-settings.tsx:122-125, 203` | Seed data loads in the screen (same class as M1 UX-5). | Required Contact person/phone/email are blank for every seeded buyer company, so the Owner cannot save a one-field change. Fix: seed the contact fields from the owner, or prefill from `contactUserId`. |
| UX-10 | nit | WF-001/003/006/009/010/012 | `apps/web/src/components/discovery/search-results.tsx:54`, `apps/web/src/components/product/related-cards.tsx:28` vs `inquiry-provider.tsx:182` | One label for one action. | "Contact Supplier" on search and PDP similar products; "Send Inquiry" elsewhere. |
| UX-11 | nit | WF-113 | `apps/web/src/components/shell/search.tsx:365+` | Product rows with a price range; categories that lead to results. | No price on product rows; categories with 0 products listed. |
| UX-12 | nit | WF-011 | `apps/web/src/app/(marketplace)/suppliers/featured/page.tsx` | "Rising in Categories" block and a "View" action per trending row. | Replaced by category filter chips; trend column shows "New" (acceptable M2 data limit). |
| UX-13 | nit | WF-008 | `apps/web/src/app/(marketplace)/suppliers/page.tsx:118-131` | Long option lists collapse behind "Show more" (default 6). | ~40 sub-categories listed flat (~700 px); "Supplier location" and "District" repeat values (also WF-003). |
| UX-14 | nit | WF-001 | `apps/web/src/app/(marketplace)/page.tsx` | Compact category tiles at 375; full rows. | 12 tiles share one icon, ~1,200 px at 375; 6 featured products in a 4-column grid leave 2 orphans. |
| UX-15 | nit | WF-130 | `apps/web/src/app/(marketplace)/contact/page.tsx:67` | D-18 "labelled placeholder". | Contact card carries the D-19 "DRAFT – not legal advice" label; use "Placeholder – pending confirmation". |
| UX-16 | nit | WF-029 | `apps/web/src/components/buyer/settings-nav.tsx` | Active tab visible at 375. | On Team, Security, Notifications and Region the active tab is cut off at the right edge; scroll into view on mount. |
| UX-17 | nit | all public M2 routes | `apps/web/src/app/(marketplace)/**` | Spec 10: skeleton on first load > 1 s. | No route-level `loading.tsx`; fine locally (20–45 ms), untested on the Neon free tier. |
| UX-18 | nit | WF-003/006/008/011 | `packages/db/seed/product-images.ts` | Sample labels fit in thumbnails. | "SAMPLE IMAGE 1/3" cut at both edges in small thumbnails (carry-over of M1 UX-35). |

## Per-screen summary
- WF-001 Homepage: matches D7. UX-1, 3, 14.
- WF-002 Category: layout matches. UX-4, 1, 13.
- WF-003/004 Search grid and list: match (Save This Search, synonym line, empty and filtered-empty, 375 filter sheet with sticky Apply). UX-2, 10, 13.
- WF-005 Card: UX-2.
- WF-006/007 PDP: match D-01, D3, D-06; tier table, sticky bar < 768, inquiry modal works.
- WF-008 Suppliers: UX-1, 3, 13.
- WF-009 Profile: tabs, trust panel and contact gating match. UX-5.
- WF-010 Collection: matches.
- WF-011 Featured hub: UX-1, 3, 12.
- WF-012 Saved: matches; Compare and RFQ correctly off under FF_SAVED_LISTS.
- WF-013 Saved searches: table → cards at 375. UX-8.
- WF-029 Settings: tab superset plus Team works; Manager view-only correct. UX-9, 16.
- WF-030 Help and tickets: match; "Orders & order requests" follows D-01.
- WF-113 Overlay: UX-7, 11.
- WF-129 About: matches D-19. WF-130 Contact: matches D4. UX-15.
- Shell: UX-6.

UX: BLOCKING=0 SHOULD_FIX=9
BLOCKING=0
