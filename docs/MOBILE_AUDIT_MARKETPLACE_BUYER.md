# Mobile audit: Marketplace + Buyer (18 Dec 2026)

Scope: the public Marketplace (`/`, catalog, collections, product and supplier pages and their 404s, search, RFQ
entry, about/help/legal/sell/trade-assurance/contact), the auth screens (`/auth/*`), buyer onboarding, and the Buyer
app (`/buyer/*`, including the checkout cart). The shared shell and UI primitives (`components/shell/*`,
`packages/ui`, global CSS) are owned by this audit; Supplier, Admin and Support are audited separately.

## Method

- **Engines, not devices.** Playwright WebKit with the `iPhone 13` descriptor (the iOS Safari engine) and Chromium
  with `Pixel 7` (Android Chrome), touch and mobile user agent on, at **375 and 430 px** wide (667 / 932 px tall).
  This is engine emulation. It does not reproduce iOS Safari's collapsing toolbar, the home indicator, the on-screen
  keyboard or real focus-zoom, so those were checked by rule (computed styles), not by eye.
- **Server:** `next dev` on the cloud Development environment (Neon `tenzen-dev`, fictional seed), buyer pages signed
  in as the seeded buyer owner (`emma.schneider@example.test`). No data was written.
- **Static pass** on every route (about 60 routes, including 8 buyer detail pages found from the lists, x 2 engines x 2 widths): horizontal page overflow
  (`scrollWidth <= innerWidth + 1`, listing any element past the right edge that is not inside a scroll box), every
  focusable `input`/`select`/`textarea` under 16 px, interactive elements under 24 px, text under 12 px, and fixed
  bottom elements.
- **Overlay pass:** on 24 key pages (signed out and in; WebKit 375 and 430, Chromium 375; 258 openings) every visible `aria-haspopup` trigger and combobox was opened
  (mobile menu, search overlay, filter sheets, sort listboxes, save-search, notifications panel, account menu, row
  action menus, image zoom, Radix selects) and checked for: fits the viewport, scrolls when taller than the screen,
  no control under 16 px inside, no element past the right edge, Escape closes it.
- **Code pass:** every `vh`, `h-screen`, `safe-area` and fixed/sticky bottom element in `apps/web/src` and
  `packages/ui/src`.

Scratch evidence (screenshots, JSON results) lives outside the repo; file names are listed in the table.

## Results

No route in scope overflows horizontally at 375 or 430 in either engine, and every overlay fits and closes. The
findings are about tap targets, iOS focus-zoom, small text and the iOS toolbar.

| # | Route | Engine / device | Width | Issue | Severity | Fix (file) | Verified by | Status |
|---|---|---|---|---|---|---|---|---|
| 1 | every page with the buyer bottom nav (`/`, catalog, PDP, search, help, legal, all `/buyer/*`) | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | Bottom nav labels (Home, Search, RFQs, Orders, Account) were a hard-coded 11 px, under the 12 px content floor and off the type scale | Medium | 12 px, same weight (`apps/web/src/components/shell/bottom-nav.tsx`) | `bottom nav labels are at least 12px and its slots at least 44px tall` (fails on the old code: 11); `fix-bottom-nav-webkit-375-{before,after}.png` | Fixed |
| 2 | `/auth/sign-up` (account type), and every RadioGroup: RFQ form, save search, filter sheets, addresses, checkout confirm, inquiry dialogs | WebKit, Chromium | 375, 430 | Radio options were a 20x20 circle; only the label text was clickable, the rest of the 44 px row was dead (WCAG 2.5.8, and the checkbox already had a full-row hit area, A11Y-04) | Medium | Row-wide hit area below md, as Checkbox (`packages/ui/src/components/choice.tsx`) | `a tap anywhere on a radio row selects it` (taps the row's bottom-right corner; fails on the old code in both engines); `fix-radio-row-tap-webkit-375-{before,after}.png` | Fixed |
| 3 | `/p/<unknown>` (product 404) and a suspended-supplier PDP | WebKit (iOS Safari zoom) | 375, 430 | Inline product search input at 14 px: iOS Safari zooms the page on focus | Medium | 16 px below md, 14 px from md (`apps/web/src/components/discovery/not-found-views.tsx`, `apps/web/src/app/(marketplace)/p/[slugId]/page.tsx`) | `PDP 404 search input is 16px` (old code: 14) and the route sweep `no overflow, no zooming inputs: /p/no-such-product-PRD-999999`; `fix-pdp-404-input-webkit-375-{before,after}.png` | Fixed. The suspended-PDP state is fixed in code but not rendered in the run (no suspended seed product) |
| 4 | every short bottom-sheet dialog (e.g. Save This Search on `/search`, confirmations) | iOS Safari | 375, 430 | Sheet capped at `85vh`. On iOS Safari `vh` is the large viewport (toolbar hidden), so with the toolbar shown the sheet can run under it and hide its title and close button | Low | `max-h-[85dvh]` below md; md+ unchanged (`packages/ui/src/components/dialog.tsx`) | `bottom-sheet dialogs cap at 85% of the visible (dynamic) viewport height` (checks the rule; emulation cannot show the toolbar) | Fixed, toolbar behaviour not observed on a device |
| 5 | all routes | WebKit, Chromium | 375, 430 | Horizontal page overflow | n/a | none needed | `no overflow, no zooming inputs: <route>` for 53 routes + 5 detail sweeps (7 detail pages), 4 projects | Pass |
| 6 | all routes | WebKit, Chromium | 375, 430 | Focusable controls under 16 px (iOS zoom) other than #3 | n/a | none needed. Header search controls are hidden below md; Radix Select's 1 px native `<select>` mirror and the contact form honeypot are not user-focusable | same sweep | Pass |
| 7 | overlays on 24 pages (mobile menu, portal navigation drawer, search overlay, filter sheets, sort and filter listboxes, save search, notifications, account menu, row action menus, image zoom, team role selects) | WebKit, Chromium | 375, 430 | Fit the screen, scroll, no small controls, close on Escape | n/a | none needed. The script's one "does not fit" hit was the rich-text editor's inline Insert link panel (in the page flow, below the fold when opened), not an overlay; its Escape check missed some Chromium exit animations, re-checked by hand: all close | `mobile menu, search overlay and filter sheet fit the screen and close`, `notifications panel and account menu fit the screen and close`, `bottom-sheet dialogs ...`; overlay script for the rest | Pass |
| 8 | `/s/<supplier>`, `/buyer/*` details, `/buyer/notifications` | WebKit, Chromium | 375, 430 | `t-mono-caps` labels (CURRENT, SHORTLISTED, timestamps) render at 11 px | Info | none: `mono-caps` is an approved 11 px token for uppercase labels and relative timestamps (`design/tokens/tokens.json`); changing it is a design-system decision | n/a | Accepted as designed |
| 9 | `/buyer` dashboard lists, `/suppliers/featured`, supplier profile, order/shipment detail back links, PDP "t-small" links | WebKit, Chromium | 375, 430 | Standalone text links 16 to 20 px tall (under 24 px) | Low | none: they sit alone in their rows or lines, so they look to qualify for the WCAG 2.5.8 spacing exception; the clearance was not measured | n/a | Not changed, not measured |
| 10 | overlays (WebKit only) | WebKit iPhone 13 | 375 | After tapping a trigger and closing with Escape, focus goes to `<body>`, not back to the trigger: Safari does not focus a tapped button, so `useReturnFocus` has nothing to return to. Keyboard use (Tab to the trigger) returns focus correctly | Info | none (platform behaviour; VoiceOver keeps its own cursor) | manual script | Not changed |
| 11 | fixed bottom bars (bottom nav, PDP sticky actions, bottom sheets) | iOS Safari | n/a | Safe areas: these use `env(safe-area-inset-bottom)`, but the viewport does not set `viewport-fit=cover`, so Safari keeps the page above the home indicator and the inset is 0. Nothing is covered. Full-height layouts already use `dvh` | n/a | none needed | code review | Pass |

### Not verified

- Physical iPhone / Android devices, the iOS toolbar and keyboard (see Method).
- Checkout review and confirm steps (`/buyer/orders/new?step=review|confirm`) with a real draft order (the order
  confirmation page was loaded for a delivered order in the static pass only): the seeded buyer's cart is empty in the shared dev database, and creating a draft there would
  change shared data. The empty cart was audited; the filled steps are covered at 375 by the existing
  `e2e/buyer/wf-020-023-checkout.spec.ts` in the `chromium-375` project.
- Buyer pages for other buyer roles (Manager, Viewer) and impersonation banners.
- Widths 768 / 1024 / 1440 were re-checked only for the changed components (every change is `max-md:` or keeps the
  md+ classes; see the regression run in the PR).

## How to run

```sh
# Fresh build + throwaway database (like CI), both engines, both widths:
E2E_MOBILE=1 pnpm e2e e2e/mobile/marketplace-buyer.mobile.spec.ts
# Against a running dev server:
E2E_MOBILE=1 PLAYWRIGHT_BASE_URL=http://localhost:3101 pnpm exec playwright test e2e/mobile/marketplace-buyer.mobile.spec.ts
```

The `mobile-*` projects exist only when `E2E_MOBILE` is set (CI installs Chromium only); the `chromium-<width>`
projects ignore `e2e/mobile/`. A fresh machine needs `pnpm exec playwright install webkit` once.
