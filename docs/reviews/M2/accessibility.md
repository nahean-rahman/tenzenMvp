# M2 accessibility review

Agent: accessibility (read-only) · Date: 30 Nov 2026 · Branch `m2-discovery` at `5faced1`, compared with `develop`.

**Result:** no blocking findings, 3 should-fix, 6 nits. No WCAG 2.1 AA failure stops a keyboard or screen-reader user from finishing an M2 discovery task. axe found no AA violations on any in-scope route at 375 or 1440 px, nor inside the overlays. Two should-fixes lose focus to `<body>` when the focused control disappears (the M1 pattern); the third is fixed phone bars hiding the focused element.

## Method
- App run in a detached worktree on port 7420 against a seeded throwaway database (embedded Postgres on 54420, worktree only). Server, database and worktree removed afterwards; no dependencies added; main tree untouched.
- Playwright with the repo's `@axe-core/playwright` 4.14: wcag2a, wcag2aa, wcag21a, wcag21aa and best-practice on 33 routes at 375 and 1440 px (66 scans); horizontal-overflow check; h1 / main / skip-link count per route; probe for targets under 44 px at 375.
- Keyboard specs: WF-113 search overlay, inquiry modal (guest and buyer), filter sheet, Save-search dialog, hero combobox, filter chips, save toggles, focus-visibility sweep on 9 routes, reduced motion.
- Manual source reading of overlays, filters, PDP actions, saved/recent lists, settings pages, search and inquiry components.

## Automated results

| Area | Routes (375 and 1440 px) | axe AA violations | Overflow at 375 | One h1, one main, skip link |
|---|---|---|---|---|
| Public | `/`, `/c/garments-textiles`, `/c/garments-textiles/knitwear`, `/search?q=cotton` (grid, list, suppliers, no results), `/p/…-PRD-5204`, `/p/nope-PRD-0000`, `/suppliers`, `/s/ananta-apparels-SUP-1002`, `/collections/eco-jute-essentials`, `/suppliers/featured`, `/help`, `/help/product-verification-badge`, `/about`, `/contact`, `/how-it-works`, `/trade-assurance`, `/sell` | 0 | none | yes |
| Buyer (Emma, Owner) | `/buyer/saved?tab=products\|suppliers\|searches`, `/buyer/recent`, `/buyer/settings/{profile,company,addresses,security,notifications,region,team}`, `/buyer/support`, `/buyer/support/new` | 0 | none | yes |

axe flagged only best-practice rules (`heading-order`, `landmark-unique`), listed as nits. No colour-contrast results.

**Confirmed working:** WF-113 overlay (Ctrl/Cmd+K and mobile icon open it; focus starts in the input and stays trapped over 40 Tab/Shift+Tab presses; Esc returns focus to the opener; full-screen on phones; results count announced via `role="status"`; "/" shortcut can be switched off, 2.1.4). Inquiry modal (focus trapped; ErrorSummary focuses the invalid field; Esc on a changed form opens the discard prompt on "Keep Editing", second Esc returns to the field; "Discard Changes" returns focus to "Send Inquiry"; guest sign-in dialog restores focus). Mobile filter sheet (trapped; Apply returns focus to "Filters (1)"; status updates). Desktop facet checkbox keeps focus. Home hero combobox (`aria-expanded`, `aria-controls`, `aria-activedescendant`, live count, Esc keeps focus). Save toggles (`aria-pressed`, focus kept, announced). Save-search dialog from its button (trapped, restored, announced). Visible focus ring on every Tab stop swept. Reduced motion drops animations to ~0.01 ms. New orange text uses `text-brand-orange-ink` (#923800); bare `text-brand-orange` only as an icon colour on dark footer tiles; `ink-subtle` input borders ~4.2:1 (meets 1.4.11).

## Findings

| ID | Severity | WCAG SC | WF-ID / component | file:line | Problem and how to reproduce | Fix |
|---|---|---|---|---|---|---|
| A11Y-01 | should-fix | 2.4.3 Focus Order | WF-002, 003, 004, 008 / `ProductFilters`, `ActiveFilterChips` | `apps/web/src/components/discovery/product-filters.tsx:256-258`; `packages/ui/src/components/discovery-filters.tsx:645-658` | At 1440, `/search?q=cotton&verification=verified`, Tab to "Remove filter: Verified", Enter → focus on `<body>`. Same for "Clear All". The chips' own fallback is unmounted because the parent renders `ActiveFilterChips` only while `active.length` > 0. | Always render `ActiveFilterChips` (it has an sr-only "No filters applied"), or move focus to the results summary/heading after the last filter is removed. |
| A11Y-02 | should-fix | 2.4.7 Focus Visible (fully obscured focus; 2.4.11 in WCAG 2.2) | WF-007 PDP mobile sticky bar; marketplace shell < 768 | `packages/ui/src/components/product-detail.tsx:464` (~93 px bar); `apps/web/src/components/product/product-actions.tsx:317`; `apps/web/src/components/shell/bottom-nav.tsx:33` (~57 px); `packages/ui/src/styles/theme.css:74` (no `scroll-padding`) | At 375 on `/p/unisex-basic-cotton-tee-160-gsm-PRD-5204`, Tab forward: Description / Specifications disclosures, related links, supplier link and footer links scroll into view behind the fixed bars; only the top of the focus ring shows (~150 of 800 px covered). | `scroll-padding-bottom` on `html` below `md` (~4rem + safe-area inset; ~10rem with the PDP bar via `:has([data-sticky-actions])`), plus `scroll-padding-top` for the 65 px sticky header. |
| A11Y-03 | should-fix | 2.4.3 Focus Order | WF-113 → WF-003 "Save this search" (also the guest sign-in return, BR-AUTH-16) | `apps/web/src/components/discovery/save-search.tsx:72-80`, `:168` | `/search?q=cotton&type=products&save=1` as a buyer: dialog auto-opens with focus in the name field (correct); Esc/Cancel → focus on `<body>` (no trigger to return to). | When auto-opened, focus the page's "Save This Search" button on close (Radix `onCloseAutoFocus` + `preventDefault` + `btnRef.current.focus()`). |
| A11Y-04 | nit | Project 44 px rule (2.5.5 AAA) | WF-029 notifications matrix, company sourcing categories, security "Sign out of my other sessions" | `apps/web/src/components/buyer/notification-settings.tsx:246,258`; `company-settings.tsx:443`; `security-settings.tsx:236`; `packages/ui/src/components/choice.tsx:68-76` | At 375 checkbox 20×20, label 20 px tall; the row has `max-md:min-h-11` but is not clickable. ≥ 24 px spacing, not an AA failure. | Make the whole row the hit area in `Checkbox`. |
| A11Y-05 | nit | Project 44 px rule | WF-001 hero type toggle; WF-003/004/008 Grid/List; WF-013 alert switches | `packages/ui/src/components/discovery-filters.tsx:105-106`; `choice.tsx:220-230` | At 375: 85×40, 44×40, Switch 44×24 with a 20 px label. | `max-md:min-h-11` in SegmentedControl; clickable Switch row. |
| A11Y-06 | nit | 1.3.1 (axe `heading-order`) | Trade assurance | `apps/web/src/app/(marketplace)/trade-assurance/page.tsx:48` | FeatureCard `h3` directly after the `h1`. | Section `h2` (sr-only is fine) or `as="h2"`. |
| A11Y-07 | nit | 1.3.1 / 2.4.1 (axe `landmark-unique`) | WF-030 `/help` (1440) | `apps/web/src/app/(marketplace)/help/page.tsx:135-140` | Two unnamed `role="search"` landmarks. | `aria-label="Search help articles"`; header form `aria-label="Site search"`. |
| A11Y-08 | nit | 1.3.1 (axe `landmark-unique`) | WF-029 notifications | `apps/web/src/components/buyer/notification-settings.tsx:196-198` | Card `section` labelled "Notifications" duplicates another landmark name. | Rename to "Notification preferences" or drop the landmark role. |
| A11Y-09 | nit | 1.3.1 / best practice | WF-012, 013, 029, 030 at 1440 | buyer portal sidebar | Five sidebar `h2`s precede the page `h1`. | Make sidebar group titles non-headings so the `h1` comes first. |

**Not findings:** "Suggestions aren't available right now" at 1440 was the audit hitting the public-read rate limit (429) from one IP; the error state is announced correctly. The PDP's duplicate desktop "Send Inquiry"/"Save" at 375 are `display:none`.

A11Y: BLOCKING=0 SHOULD_FIX=3
BLOCKING=0
