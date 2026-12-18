# Mobile audit: Supplier Portal, Admin & Operations Console, Support Console

Date: 18 Dec 2026. Branch `fix/mobile-portals`. Scope: every page under `/supplier/*`, `/admin/*` (including finance, verification, moderation, disputes) and `/support/*` at 375–430 px.

## Method

- **Engines (emulation, not physical devices).** Playwright WebKit as `devices["iPhone 13"]` (the iOS Safari engine) and Chromium as `devices["Pixel 7"]`, with touch, `isMobile` and the mobile viewport meta. Every route was measured at 375 × 667 and 430 × 932. Nothing here was run on a physical iPhone or Android phone, so real-device Safari behaviour (dynamic toolbar, safe-area insets that are 0 in emulation, keyboard overlap) is **not verified**.
- **Data.** The dev server (`next dev`, port 3102) on the cloud dev database (Neon `tenzen-dev`, fictional seed). The supplier pages use the seed owner of SUP-1001 (`kamal.hossain@example.test`). The admin pages use a Super Admin, and the support pages use a Support agent. Each is a fresh 2FA-enrolled staff member that the spec creates through `e2e/auth/staff-api.ts` (`enrolledStaffSession`), never a seed staff account. Detail pages follow the first matching link on their list page, so they use whatever records exist.
- **Checks per route.** (1) Page overflow: `scrollWidth − innerWidth ≤ 1`. (2) Elements past the right edge outside a scroll container. (3) Focusable `input` / `select` / `textarea` with computed font size < 16 px (iOS zoom). (4) Tap targets under 24 × 24 px, counting the transparent `::after` hit area of the shared `tapTarget` recipe. (5) Text under 12 px. (6) Fixed or sticky elements at the bottom edge. (7) For 8 interactive states, the open dialog, drawer or menu must fit the viewport, its close control must be ≥ 44 px, and it must scroll. Full-page screenshots for every route, engine and width are in the scratch directory (not committed). Their names are listed in the table below as `<project>-<width>-<route key>.png`.
- **Regression spec.** `e2e/mobile/portals.mobile.spec.ts`. It covers every route in both mobile projects at 375 and 430 px and asserts no page overflow and no text control under 16 px, plus a targeted assertion for each fix (tagged `@mobile-fix`). The new `mobile-webkit` and `mobile-chromium` projects in `playwright.config.ts` run only `e2e/mobile/*.mobile.spec.ts`. The spec skips itself in the width projects, so the existing width projects are unchanged.

Commands:

```sh
# full harness (throwaway DB + built app), like every other spec
pnpm e2e --project=mobile-webkit --project=mobile-chromium e2e/mobile/portals.mobile.spec.ts
# against a running dev server on the cloud dev DB (creates two staff users per worker there)
node scripts/with-dev-env.mjs env PLAYWRIGHT_BASE_URL=http://localhost:3102 pnpm exec playwright test \
  e2e/mobile/portals.mobile.spec.ts --project=mobile-webkit --project=mobile-chromium --workers=3
```

## Summary

- **Horizontal overflow:** none on any of the 85 reachable routes, on either engine, at either width. Tables already switch to card views or sit in their own scroll containers (the roles matrix scrolls inside its box, with a sticky first column).
- **iOS input zoom:** none. Every real text control uses the shared `controlBase` (16 px below `md`). The only controls under 16 px were Radix's hidden native `<select>` mirrors (1 px, `aria-hidden`, not focusable), which cannot zoom. The spec excludes them on purpose.
- **Modals, drawers and menus** (RFQ filters sheet, create-custom-role drawer, ticket assign dialog, settlement action dialog, admin order action dialog, user row menu, and others) fit 375 px, scroll their body, and have 44 × 44 close buttons.
- **Fixed in this branch (app components):** 10 tap-target findings (Medium) and 1 copy finding (Low). See Findings.
- **Shared-component findings (not fixed here; owned by the shell/UI agent):** S1–S4 below.

## Findings

| # | Route | Device / engine | Width | Issue | Severity | Fix (file) | Verified by | Status |
|---|---|---|---|---|---|---|---|---|
| F1 | `/admin` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | "Open Finance" and "View Audit Logs" card links were 16 px tall (below the 24 px WCAG 2.5.8 floor and the 44 px mobile target) | Medium | `tapTarget` hit area: `apps/web/src/components/admin/dashboard/dashboard-screen.tsx` | `admin-home … @mobile-fix`; before: `mobile-webkit-375-admin-home.png` | fixed, verified |
| F2 | `/support` | both | 375, 430 | "View all my tickets" and "All escalations" were 16 px tall | Medium | `tapTarget`: `apps/web/src/components/support/dashboard-screen.tsx` | `support-home … @mobile-fix`; before: `mobile-webkit-375-support-home.png` | fixed, verified |
| F3 | `/admin/settings/system` | both | 375, 430 | "Exchange Rates" card action was 16 px tall | Medium | `tapTarget`: `apps/web/src/components/admin/settings/system-screen.tsx` | `admin-settings-system … @mobile-fix`; before: `mobile-webkit-375-admin-settings-system.png` | fixed, verified |
| F4 | `/admin/disputes/:id` | both | 375, 430 | "Add a note in Mediation" was 16 px tall | Medium | `tapTarget`: `apps/web/src/components/disputes/admin-detail-screen.tsx` | `admin-dispute … @mobile-fix`; before: `mobile-webkit-375-admin-dispute.png` | fixed, verified |
| F5 | `/supplier/orders/:id` | both | 375, 430 | "View payment history" was 20 px tall | Medium | `tapTarget`: `apps/web/src/components/supplier/orders/order-detail.tsx` | `supplier-order … @mobile-fix`; before: `mobile-webkit-375-supplier-order.png` | fixed, verified |
| F6 | `/supplier/inquiries/:id` | both | 375, 430 | "View Order ORD-…" was 20 px tall | Medium | `tapTarget`: `apps/web/src/components/supplier/inquiries/inquiry-detail.tsx` | `supplier-inquiry … @mobile-fix`; before: `mobile-webkit-375-supplier-inquiry.png` | fixed, verified |
| F7 | `/admin/orders/lifecycle` | both | 375, 430 | "Operations Monitor" header link was 20 px tall | Medium | `tapTarget`: `apps/web/src/components/admin/orders/lifecycle-screen.tsx` | `admin-orders-lifecycle … @mobile-fix`; before: `mobile-webkit-375-admin-orders-lifecycle.png` | fixed, verified |
| F8 | `/admin/users` | both | 375, 430 | User name link (the card's primary action) was 20 px tall | Medium | `tapTarget`: `apps/web/src/components/admin/users/users-screen.tsx` | `admin-users … @mobile-fix`; before: `mobile-webkit-375-admin-users.png` | fixed, verified |
| F9 | `/supplier/products` | both | 375, 430 | Product name link (row primary action) was 20 px tall | Medium | `tapTarget`: `apps/web/src/components/supplier/products/product-list.tsx` | `supplier-products … @mobile-fix`; before: `mobile-webkit-375-supplier-products.png` | fixed, verified |
| F10 | `/admin/verification` | both | 375, 430 | Supplier name link and the queue-count buttons ("Pending review", …) were 20 px tall, stacked 36 px apart | Medium | `tapTarget` on the link, `max-md:min-h-11` on the buttons: `apps/web/src/components/verification/dashboard.tsx` | `admin-verification … @mobile-fix`; before: `mobile-webkit-375-admin-verification.png` | fixed, verified |
| F11 | `/admin/settings/roles` | both | all | "1 permissions" (plural with a count of 1) in the system-role list | Low | singular/plural: `apps/web/src/components/admin/settings/roles-screen.tsx` | `admin-settings-roles … @mobile-fix` | fixed, verified |
| L1 | `/admin/verification/:caseId/review` | both | 375, 430 | "queue detail (triage and decision)" link is 16 px tall | Low | none: it is inline in a sentence (WCAG 2.5.8 inline exception) | audit only | accepted |
| L2 | `/admin/audit`, `/admin/settings/roles`, `/admin/settings/notifications`, `/support/tickets/:id`, verification case | both | 375, 430 | Timestamps, IPs, object ids and permission keys use the approved `t-mono-caps` token (11 px, < 12 px) | Low | none: approved token (design/tokens). Raising it is a design-token decision, routed to the lead | audit only | open (design decision) |

The "after" state of F1–F10 is an invisible 44 × 44 `::after` hit area (no visual change), so it is verified by measurement in the spec, not by screenshot. Desktop is unchanged: the recipe and `max-md:min-h-11` apply only below 768 px. The existing specs of every touched component ran at 375 and 1280 (see Verification).

## Shared-component findings (for the shell / UI owner; not edited here)

| # | Component | Issue | Severity | Suggested fix |
|---|---|---|---|---|
| S1 | `packages/ui` `Checkbox` / `RadioGroup` (`choice.tsx`) | The control box is 20 × 20 px. The label is clickable, but the box alone is below 24 px (admin list filters such as "Disputed only" and "Flagged only", moderation approve/reject radios, support new-ticket channel radios, notification matrix checkboxes) | Low–Medium | Give the box a 24 px (better 44 px) hit area below md, e.g. the `tapTarget` recipe |
| S2 | `packages/ui` `Drawer` (`drawer.tsx`) | The footer (`px-4 py-4`) has no `env(safe-area-inset-bottom)` padding. Full-height drawers (create custom role, ticket assign, RFQ filters) put Cancel / Apply at the very bottom, under the iOS home indicator | Medium (iOS only, not verifiable in emulation) | `pb-[calc(1rem+env(safe-area-inset-bottom))]` on the footer (`Dialog` already does this) |
| S3 | `packages/ui` `Dialog` (`dialog.tsx`) | The mobile bottom sheet uses `max-h-[85vh]`. On iOS Safari, `vh` is the large viewport, so with the toolbar shown the top of a tall sheet can sit under the toolbar | Low | `max-h-[85dvh]` (keep `vh` as a fallback) |
| S4 | Next.js dev indicator | The "N" dev-tools bubble covers the bottom-left of every page in `next dev` | Info (dev only) | none needed; not in production builds |

## Route coverage

Route key = the test name in `e2e/mobile/portals.mobile.spec.ts`. Detail ids are those the spec found on the dev database.

| Route | Device / engine | Width | Issue | Severity | Fix (file) | Verified by | Status |
|---|---|---|---|---|---|---|---|
| `/supplier` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-home` + `mobile-webkit-375-supplier-home.png` | pass |
| `/supplier/company` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-company` + `mobile-webkit-375-supplier-company.png` | pass |
| `/supplier/products` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | no overflow, no text control < 16 px; tap-target / copy issue F9 (see Findings) | see F9 | see F9 | `supplier-products` + `mobile-webkit-375-supplier-products.png` | fixed |
| `/supplier/products/new` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-products-new` + `mobile-webkit-375-supplier-products-new.png` | pass |
| `/supplier/products/import` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-products-import` + `mobile-webkit-375-supplier-products-import.png` | pass |
| `/supplier/products/PRD-6302` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-product` + `mobile-webkit-375-supplier-product.png` | pass |
| `/supplier/products/PRD-6302/edit` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-product-edit` + `mobile-webkit-375-supplier-product-edit.png` | pass |
| `/supplier/inquiries` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-inquiries` + `mobile-webkit-375-supplier-inquiries.png` | pass |
| `/supplier/inquiries/INQ-3311` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | no overflow, no text control < 16 px; tap-target / copy issue F6 (see Findings) | see F6 | see F6 | `supplier-inquiry` + `mobile-webkit-375-supplier-inquiry.png` | fixed |
| `/supplier/rfqs` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-rfqs` + `mobile-webkit-375-supplier-rfqs.png` | pass |
| `/supplier/rfqs/saved` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-rfqs-saved` + `mobile-webkit-375-supplier-rfqs-saved.png` | pass |
| `/supplier/rfqs?view=all` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-rfqs-all` + `mobile-webkit-375-supplier-rfqs-all.png` | pass |
| `/supplier/rfqs/RFQ-8822` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-rfq` + `mobile-webkit-375-supplier-rfq.png` | pass |
| `/supplier/quotations` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-quotations` + `mobile-webkit-375-supplier-quotations.png` | pass |
| `/supplier/quotations/QT-1056` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-quotation` + `mobile-webkit-375-supplier-quotation.png` | pass |
| `/supplier/quotations/new?rfq=RFQ-8822` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-quotation-new` + `mobile-webkit-375-supplier-quotation-new.png` | pass |
| `/supplier/orders` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-orders` + `mobile-webkit-375-supplier-orders.png` | pass |
| `/supplier/orders/ORD-24070` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | no overflow, no text control < 16 px; tap-target / copy issue F5 (see Findings) | see F5 | see F5 | `supplier-order` + `mobile-webkit-375-supplier-order.png` | fixed |
| `/supplier/shipments` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-shipments` + `mobile-webkit-375-supplier-shipments.png` | pass |
| `/supplier/shipments/SHP-7755` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-shipment` + `mobile-webkit-375-supplier-shipment.png` | pass |
| `/supplier/finance` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-finance` + `mobile-webkit-375-supplier-finance.png` | pass |
| `/supplier/finance/invoices` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-invoices` + `mobile-webkit-375-supplier-invoices.png` | pass |
| `/supplier/finance/payouts` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-payouts` + `mobile-webkit-375-supplier-payouts.png` | pass |
| `/supplier/finance/settlements` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-settlements` + `mobile-webkit-375-supplier-settlements.png` | pass |
| `supplier-settlement` (detail) | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | not audited: the seed supplier SUP-1001 has no such record on the dev database (empty list) | — | — | `supplier-settlement` (skips with reason) | **not verified** |
| `/supplier/notifications` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-notifications` + `mobile-webkit-375-supplier-notifications.png` | pass |
| `/supplier/settings` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-settings` + `mobile-webkit-375-supplier-settings.png` | pass |
| `/supplier/settings/profile` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-settings-profile` + `mobile-webkit-375-supplier-settings-profile.png` | pass |
| `/supplier/settings/security` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-settings-security` + `mobile-webkit-375-supplier-settings-security.png` | pass |
| `/supplier/settings/team` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-settings-team` + `mobile-webkit-375-supplier-settings-team.png` | pass |
| `/supplier/settings/notifications` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-settings-notifications` + `mobile-webkit-375-supplier-settings-notifications.png` | pass |
| `/supplier/support` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-support` + `mobile-webkit-375-supplier-support.png` | pass |
| `/supplier/support/new` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-support-new` + `mobile-webkit-375-supplier-support-new.png` | pass |
| `supplier-ticket` (detail) | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | not audited: the seed supplier SUP-1001 has no such record on the dev database (empty list) | — | — | `supplier-ticket` (skips with reason) | **not verified** |
| `/supplier/verification` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-verification` + `mobile-webkit-375-supplier-verification.png` | pass |
| `/supplier/verification/resubmit` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `supplier-verification-resubmit` + `mobile-webkit-375-supplier-verification-resubmit.png` | pass |
| `/admin` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | no overflow, no text control < 16 px; tap-target / copy issue F1 (see Findings) | see F1 | see F1 | `admin-home` + `mobile-webkit-375-admin-home.png` | fixed |
| `/admin/users` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | no overflow, no text control < 16 px; tap-target / copy issue F8 (see Findings) | see F8 | see F8 | `admin-users` + `mobile-webkit-375-admin-users.png` | fixed |
| `/admin/users/:caseId` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-user` + `mobile-webkit-375-admin-user.png` | pass |
| `/admin/suppliers` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-suppliers` + `mobile-webkit-375-admin-suppliers.png` | pass |
| `/admin/verification` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | no overflow, no text control < 16 px; tap-target / copy issue F10 (see Findings) | see F10 | see F10 | `admin-verification` + `mobile-webkit-375-admin-verification.png` | fixed |
| `/admin/verification/audit` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-verification-audit` + `mobile-webkit-375-admin-verification-audit.png` | pass |
| `/admin/verification/:caseId` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-verification-case` + `mobile-webkit-375-admin-verification-case.png` | pass |
| `/admin/verification/:caseId/review` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-verification-review` + `mobile-webkit-375-admin-verification-review.png` | pass |
| `/admin/moderation` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-moderation` + `mobile-webkit-375-admin-moderation.png` | pass |
| `/admin/moderation/PRD-6303` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-moderation-item` + `mobile-webkit-375-admin-moderation-item.png` | pass |
| `/admin/categories` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-categories` + `mobile-webkit-375-admin-categories.png` | pass |
| `/admin/categories/hs-codes` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-hs-codes` + `mobile-webkit-375-admin-hs-codes.png` | pass |
| `/admin/inquiries` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-inquiries` + `mobile-webkit-375-admin-inquiries.png` | pass |
| `/admin/inquiries/INQ-3311` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-inquiry` + `mobile-webkit-375-admin-inquiry.png` | pass |
| `/admin/rfqs` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-rfqs` + `mobile-webkit-375-admin-rfqs.png` | pass |
| `/admin/rfqs/RFQ-8822` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-rfq` + `mobile-webkit-375-admin-rfq.png` | pass |
| `/admin/quotations` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-quotations` + `mobile-webkit-375-admin-quotations.png` | pass |
| `/admin/quotations/QT-1056` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-quotation` + `mobile-webkit-375-admin-quotation.png` | pass |
| `/admin/orders` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-orders` + `mobile-webkit-375-admin-orders.png` | pass |
| `/admin/orders/lifecycle` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | no overflow, no text control < 16 px; tap-target / copy issue F7 (see Findings) | see F7 | see F7 | `admin-orders-lifecycle` + `mobile-webkit-375-admin-orders-lifecycle.png` | fixed |
| `/admin/orders/ORD-24054` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-order` + `mobile-webkit-375-admin-order.png` | pass |
| `/admin/shipments` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-shipments` + `mobile-webkit-375-admin-shipments.png` | pass |
| `/admin/shipments/SHP-7755` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-shipment` + `mobile-webkit-375-admin-shipment.png` | pass |
| `/admin/finance` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-finance` + `mobile-webkit-375-admin-finance.png` | pass |
| `/admin/finance/exceptions` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-finance-exceptions` + `mobile-webkit-375-admin-finance-exceptions.png` | pass |
| `/admin/finance/invoices` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-invoices` + `mobile-webkit-375-admin-invoices.png` | pass |
| `/admin/finance/invoices/INV-4408` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-invoice` + `mobile-webkit-375-admin-invoice.png` | pass |
| `/admin/finance/settlements` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-settlements` + `mobile-webkit-375-admin-settlements.png` | pass |
| `/admin/finance/settlements/STL-0414` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-settlement` + `mobile-webkit-375-admin-settlement.png` | pass |
| `/admin/disputes` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-disputes` + `mobile-webkit-375-admin-disputes.png` | pass |
| `/admin/disputes/DSP-0113` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | no overflow, no text control < 16 px; tap-target / copy issue F4 (see Findings) | see F4 | see F4 | `admin-dispute` + `mobile-webkit-375-admin-dispute.png` | fixed |
| `/admin/audit` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-audit` + `mobile-webkit-375-admin-audit.png` | pass |
| `/admin/settings` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-settings` + `mobile-webkit-375-admin-settings.png` | pass |
| `/admin/settings/marketplace` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-settings-marketplace` + `mobile-webkit-375-admin-settings-marketplace.png` | pass |
| `/admin/settings/orders` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-settings-orders` + `mobile-webkit-375-admin-settings-orders.png` | pass |
| `/admin/settings/currency` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-settings-currency` + `mobile-webkit-375-admin-settings-currency.png` | pass |
| `/admin/settings/verification` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-settings-verification` + `mobile-webkit-375-admin-settings-verification.png` | pass |
| `/admin/settings/notifications` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-settings-notifications` + `mobile-webkit-375-admin-settings-notifications.png` | pass |
| `/admin/settings/roles` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | no overflow, no text control < 16 px; tap-target / copy issue F11 (see Findings) | see F11 | see F11 | `admin-settings-roles` + `mobile-webkit-375-admin-settings-roles.png` | fixed |
| `/admin/settings/security` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `admin-settings-security` + `mobile-webkit-375-admin-settings-security.png` | pass |
| `/admin/settings/system` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | no overflow, no text control < 16 px; tap-target / copy issue F3 (see Findings) | see F3 | see F3 | `admin-settings-system` + `mobile-webkit-375-admin-settings-system.png` | fixed |
| `/support` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | no overflow, no text control < 16 px; tap-target / copy issue F2 (see Findings) | see F2 | see F2 | `support-home` + `mobile-webkit-375-support-home.png` | fixed |
| `/support/tickets` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `support-tickets` + `mobile-webkit-375-support-tickets.png` | pass |
| `/support/tickets/new` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `support-tickets-new` + `mobile-webkit-375-support-tickets-new.png` | pass |
| `/support/tickets/TKT-8821` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `support-ticket` + `mobile-webkit-375-support-ticket.png` | pass |
| `/support/search` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `support-search` + `mobile-webkit-375-support-search.png` | pass |
| `/support/sla` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `support-sla` + `mobile-webkit-375-support-sla.png` | pass |
| `/support/kb` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `support-kb` + `mobile-webkit-375-support-kb.png` | pass |
| `/support/kb/new` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `support-kb-new` + `mobile-webkit-375-support-kb-new.png` | pass |
| `/support/kb/:caseId` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `support-kb-article` + `mobile-webkit-375-support-kb-article.png` | pass |
| `/support/settings` | WebKit iPhone 13, Chromium Pixel 7 | 375, 430 | none blocking (page overflow 0 px, no text control < 16 px) | — | — | `support-settings` + `mobile-webkit-375-support-settings.png` | pass |

Not audited: the catch-all `[...rest]` 404 pages, `/admin/sign-in` and `/support/sign-in` (sign-in screens belong to the auth area), and `/supplier/products/:id/appeal` and `/supplier/orders/:id/dispute` (only reachable for rejected products or disputable orders, and SUP-1001 has none on the dev database). The supplier settlement and ticket detail pages have no record for SUP-1001 there either, so the spec skips them with a reason. On a freshly seeded throwaway database (`pnpm e2e`) they may resolve.

## Verification

- `e2e/mobile/portals.mobile.spec.ts`, `mobile-webkit` + `mobile-chromium`, against the dev server (18 Dec 2026, after merging `origin/develop`): **170 passed, 4 skipped** (the supplier settlement and ticket detail routes, which have no record; skipped with that reason), 17.6 min.
- The spec catches the issue: with the fix removed from `system-screen.tsx`, `admin-settings-system` failed with "tap target height: expected >= 44, received 16" (checked on WebKit, then restored).
- The same spec on the `pnpm e2e` harness (throwaway seeded database, production build, `E2E_PORT=3122`): **170 passed, 4 skipped** (the same two routes; the seed has no settlement or ticket for SUP-1001), 3.3 min. A detail route waits up to 30 s for its list to render a matching link, because under eight parallel workers a list can render late.
- Existing specs of the touched components at `chromium-375` and `chromium-1280` (`pnpm e2e`): `admin/wf-058-dashboard`, `support/wf-077-078-080-dashboard-list-queue`, `admin/wf-075-settings`, `admin/wf-072-073-106-109-disputes`, `supplier/wf-050-order-detail`, `supplier/wf-044-045-inquiries`, `admin/wf-067-trade-monitoring`, `admin/users`, `admin/console-width`, `supplier/products-list`, `verification/console` and `admin/wf-067-roles-states`: **145 passed, 7 skipped** (existing width-gated skips), 0 failed.
