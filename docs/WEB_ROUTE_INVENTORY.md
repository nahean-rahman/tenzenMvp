# Web route inventory
Owner: tech-writer. This inventory was generated from the actual route tree under `apps/web/src/app` (branch `m1-supply`, 30 Nov 2026; M2 routes added from the tree on `m2-discovery`, 30 Nov 2026, T2-33; M3 routes added from the tree on `m3-quoting`, 1 Dec 2026, T3-38; M5 pages and API handlers added from the tree on `m5-money-trust-support`, 4 Dec 2026, T5-29) and checked by reading each `page.tsx`, `layout.tsx` and `route.ts`. The M1 API rows were generated from `docs/api/openapi.yaml`, and every one was checked against an existing `route.ts` that exports the method. Only routes that exist in the code are listed. Screens for later milestones are tracked in `docs/WIREFRAME_INVENTORY.md` and `docs/TRACEABILITY.md`.

How to read the columns:
- **Auth:**
  - `public`: no session needed.
  - `user`: any signed-in user, with staff also needing TOTP in this session.
  - `workspace:<kind>`: the layout guard `requireWorkspaceAccess(kind)`. With no session it redirects to the right sign-in page with `?next=`. Staff without TOTP go to the 2FA step. Callers without the role see the in-shell Permission Denied page.
  - `+ key`: the page also checks that permission key on the server (`guardSupplierPage`, `adminPageAccess`, `verificationPageAccess`). Without it the caller sees the in-shell Permission Denied page. The API behind the page checks the same key.
  - `flag`: a D-10 feature flag. While it is off the page returns 404, like its API.
- **Rendering:** `dynamic` means `force-dynamic` or session-dependent.
- **Indexable:** staging and previews send `X-Robots-Tag: noindex, nofollow` on every response and `robots.txt` disallows everything (`ROBOTS_NOINDEX`). The column states the page's own intent for production.

## Pages
| Route | App | WF-IDs | Auth | Roles | Rendering | Indexable | Status |
|---|---|---|---|---|---|---|---|
| `/` | Marketplace | WF-001 homepage (CATL-01, SRCH-01 hero type-ahead, save, Send inquiry); shell WF-110, 111, 112, 113, 116 | public | all | dynamic | yes (production) | M2 built; WF in_progress (pending T2-34 gate) |
| `/onboarding/buyer` | Marketplace | WF-132 (step 3) | user (`requireUser`); a user who already has a buyer company is redirected to `/buyer` | signed-in users | dynamic | no | M0 done |
| `/onboarding/supplier` | Marketplace | WF-031, WF-032, WF-033 (three-step supplier registration) | user (`requireUser`). Staff are denied while `FF_STAFF_NO_COMPANY` is on; supplier members who are not the Owner are denied (`supplier.company.legal.manage`) | signed-in users; Owner of the registering company | dynamic | no | M1 done |
| `/auth/sign-in` | Auth | WF-131 | public (signed-in → `/auth/continue`) | all | dynamic | no (`noindex` metadata) | M0 done |
| `/auth/sign-up` | Auth | WF-132 (step 1) | public (signed-in → `/auth/continue`) | all | dynamic | no | M0 done |
| `/auth/verify-email` | Auth | WF-132 (step 2) | public | all | dynamic | no | M0 done |
| `/auth/forgot` | Auth | WF-131, WF-056, WF-076 (`?portal=admin\|support`) | public | all | dynamic | no | M0 done |
| `/auth/reset` | Auth | WF-131 | public; redirects to `/auth/reset/{token}` or `/auth/forgot` | all | dynamic | no | M0 done |
| `/auth/reset/[token]` | Auth | WF-131, WF-056, WF-076 | public | all | dynamic | no | M0 done |
| `/auth/continue` | Auth | WF-131, WF-057 (post-sign-in router) | session; none → `/auth/sign-in`, staff without TOTP → console 2FA step | all | dynamic | no | M0 done |
| `/auth/invite/[token]` | Auth | no wireframe (built from the WF-131/132 auth layout); used by WF-037 team and WF-059 staff invitations | public; the token is checked with TEAM-08 in a POST body, a malformed token shows the invalid state without a request; `referrer: no-referrer` | invitees | dynamic | no | M1 done |
| `/buyer` | Buyer portal | WF-110, 111, 114, 115 (shell) | workspace:buyer | buyer company members | dynamic | no | M0 shell; dashboard placeholder (M4) |
| `/buyer/[...rest]` | Buyer portal | WF-122 (in-portal 404) | workspace:buyer | buyer company members | dynamic | no | M0 done |
| `/supplier` | Supplier portal | WF-035 dashboard; WF-110, 111, 114, 115 (shell) | workspace:supplier + `supplier.company.view` | all supplier roles (finance tiles need `supplier.finance.view`) | dynamic | no | M1 done |
| `/supplier/company` | Supplier portal | WF-036 | workspace:supplier + `supplier.company.view` (edit: `supplier.company.edit`; legal fields: `supplier.company.legal.manage`) | all supplier roles (view) | dynamic | no | M1 done |
| `/supplier/verification` | Supplier portal | WF-034 | workspace:supplier + `supplier.verification.view` | all supplier roles (view); Owner, Manager (documents); Owner (submit) | dynamic | no | M1 done |
| `/supplier/verification/resubmit` | Supplier portal | WF-087 | workspace:supplier + `supplier.verification.view` (replace documents: `supplier.verification.documents.write`; resubmit: `supplier.verification.submit`) | Owner, Manager | dynamic | no | M1 done |
| `/supplier/settings/team` | Supplier portal | WF-037 | workspace:supplier + `supplier.team.manage` | Owner | dynamic | no | M1 done |
| `/supplier/products` | Supplier portal | WF-038 | workspace:supplier + `supplier.products.view` | all supplier roles (view); Owner, Manager, Sales (write); Owner, Manager (archive, bulk) | dynamic | no | M1 done |
| `/supplier/products/new` | Supplier portal | WF-040 | workspace:supplier + `supplier.products.write` | Owner, Manager, Sales | dynamic | no | M1 done |
| `/supplier/products/import` | Supplier portal | WF-042 | workspace:supplier + `supplier.products.manage`; flag `FF_PRODUCT_CSV_IMPORT` | Owner, Manager | dynamic | no | M1 done |
| `/supplier/products/[productId]` | Supplier portal | WF-039 | workspace:supplier + `supplier.products.view`; another company's product → not-found state | all supplier roles | dynamic | no | M1 done |
| `/supplier/products/[productId]/edit` | Supplier portal | WF-041 | workspace:supplier + `supplier.products.write` | Owner, Manager, Sales | dynamic | no | M1 done |
| `/supplier/products/[productId]/appeal` | Supplier portal | WF-043 | workspace:supplier + `supplier.products.view` (appealing needs `supplier.products.write`, checked by PRD-16); flag `FF_MODERATION_APPEALS` | Owner, Manager, Sales | dynamic | no | M1 done |
| `/rfq/new` | Marketplace | WF-014 entry for guests ("Sign in to post an RFQ"); forwards `supplier`, `category`, `q`, `quantity`, `destination` (≤ 200 chars each) | public; signed-in users are redirected to `/buyer/rfqs/new` | all | dynamic | no (`noindex, nofollow` everywhere; robots.txt `Disallow: /rfq/`, SEO-M3-01) | M3 built; WF Done (trace-check M3, gate T3-39 pending) |
| `/buyer/rfqs` | Buyer portal | WF-016 My RFQs (status tabs, search, delete draft) | workspace:buyer + `buyer.rfqs.view` (Post an RFQ shown with `buyer.rfqs.write`) | buyer owner, manager, viewer | dynamic | no | M3 built; WF Done (trace-check M3, gate T3-39 pending) |
| `/buyer/rfqs/new` | Buyer portal | WF-014/015 four-step create + Preview (`?draft=`, `?supplier=`, `?step=`) | workspace:buyer + `buyer.rfqs.write` | buyer owner, manager | dynamic | no | M3 built; WF Done (trace-check M3, gate T3-39 pending) |
| `/buyer/rfqs/[rfqId]` | Buyer portal | WF-017 RFQ detail, supplier responses and quotation actions | workspace:buyer + `buyer.rfqs.view` (actions per key); another company's or malformed id → not-found state | buyer owner, manager, viewer | dynamic | no | M3 built; WF Done (trace-check M3, gate T3-39 pending) |
| `/buyer/rfqs/[rfqId]/compare` | Buyer portal | WF-018 comparison of 2–4 quotations (`?ids=`) | workspace:buyer + `buyer.rfqs.view` | buyer owner, manager, viewer (actions: owner, manager) | dynamic | no | M3 built; WF Done (trace-check M3, gate T3-39 pending) |
| `/buyer/quotations` | Buyer portal | all received quotations (spec-only, F-QT-02; BQT-01) | workspace:buyer + `buyer.quotations.view` | buyer owner, manager, viewer | dynamic | no | M3 built; WF Done (trace-check M3, gate T3-39 pending) (covered by the WF-019 row) |
| `/buyer/inquiries`, `/buyer/inquiries/[inquiryId]` | Buyer portal | WF-019 inbox and thread (split view from 1024 px) | workspace:buyer + `buyer.inquiries.view` | buyer owner, manager, viewer | dynamic | no | M3 built; WF Done (trace-check M3, gate T3-39 pending) |
| `/supplier/inquiries`, `/supplier/inquiries/[inquiryId]` | Supplier portal | WF-044 inbox, WF-045 detail (reply, internal note, assign, close, send quotation); title "INQ-… · Inquiry" | workspace:supplier + `supplier.inquiries.view` (write actions `supplier.inquiries.write`) | owner, manager, sales, logistics, viewer per spec 12 | dynamic | no | M3 built; WF Done (trace-check M3, gate T3-39 pending) |
| `/supplier/rfqs`, `/supplier/rfqs/saved`, `/supplier/rfqs/[rfqId]` | Supplier portal | WF-046 RFQ Marketplace feed, saved RFQs (spec-only, F-RFQ-06) and RFQ detail; a `pending` company that finished registration reads open RFQs with the quote lock and is told quoting waits for verification; one still registering sees invited RFQs only and is sent to finish registration (B-81, approved D-31) | workspace:supplier + `supplier.rfqs.view` (guard in `components/supplier/rfqs/feed-page.tsx`); RFQ not visible → not-found state | supplier roles with `supplier.rfqs.view` (Finance has none) | dynamic | no | M3 built; WF Done (trace-check M3, gate T3-39 pending) |
| `/supplier/quotations`, `/supplier/quotations/new`, `/supplier/quotations/[quotationId]` | Supplier portal | WF-048 list (D5 tabs), WF-047 composer (`?rfq=` / `?inquiry=`), quotation view with versions | workspace:supplier + `supplier.quotations.view` (composer `supplier.quotations.write`) | owner, manager, sales (write); finance, viewer (view) | dynamic | no | M3 built; WF Done (trace-check M3, gate T3-39 pending) |
| `/admin/inquiries`, `/admin/rfqs`, `/admin/quotations` (+ `/[id]` details) | Admin console | WF-067 trade monitoring lists and details | workspace:admin + `admin.trade.view` (actions `admin.trade.flag` / `admin.trade.manage`) | Super Admin, Verification, Moderator, Operations, Disputes, Support (Finance denied) | dynamic | no | M3 built; WF Done (trace-check M3, gate T3-39 pending) |
| `/supplier/[...rest]` | Supplier portal | WF-122 | workspace:supplier | supplier company members | dynamic | no | M0 done |
| `/admin/sign-in` | Admin console | WF-056; `?step=two-factor` is WF-057 | public (outside the console guard) | staff | dynamic | no | M0 done |
| `/admin` | Admin console | WF-110, 115 (console shell) | workspace:admin (staff + TOTP) + `admin.dashboard.view` | staff with `admin.dashboard.view` (Support gets Permission Denied with an exit to its own home) | dynamic | no | M0 shell; dashboard placeholder (M5) |
| `/admin/users` | Admin console | WF-059 | workspace:admin + `admin.users.view` | 7 staff roles (view); Super Admin, Operations (suspend); Super Admin (invite staff; export behind `FF_EXTRA_EXPORTS`, off) | dynamic | no | M1 done |
| `/admin/users/[userId]` | Admin console | WF-060 | workspace:admin + `admin.users.view` | 7 staff roles (view); actions per key (suspend, reset access, staff roles, read-only impersonation for Super Admin and Support) | dynamic | no | M1 done |
| `/admin/suppliers` | Admin console | WF-061 | workspace:admin + `admin.suppliers.view` | 7 staff roles (view); Super Admin, Verification (decide) | dynamic | no | M1 done |
| `/admin/verification` | Admin console | WF-085 | workspace:admin + `admin.verification.view` | Super Admin, Verification, Moderator, Operations, Disputes, Support | dynamic | no | M1 done |
| `/admin/verification/[caseId]` | Admin console | WF-062 | workspace:admin + `admin.verification.view` (review actions: `admin.verification.review`) | view roles as WF-085; Super Admin, Verification (review) | dynamic | no | M1 done |
| `/admin/verification/[caseId]/review` | Admin console | WF-086 (compliance view, document viewer); per-case history for WF-088 | workspace:admin + `admin.verification.view` | as WF-062 | dynamic | no | M1 done |
| `/admin/verification/audit` | Admin console | WF-088 (cross-supplier verification audit trail) | workspace:admin + `admin.verification.view` (export: VCASE-14 behind `FF_EXTRA_EXPORTS`, off) | view roles as WF-085 | dynamic | no | M1 done |
| `/admin/moderation` | Admin console | WF-063 | workspace:admin + `admin.moderation.view` | Super Admin, Verification, Moderator, Operations, Disputes, Support | dynamic | no | M1 done |
| `/admin/moderation/[productId]` | Admin console | WF-064 | workspace:admin + `admin.moderation.view` (decide: `admin.moderation.decide`) | view roles as WF-063; Super Admin, Moderator (decide) | dynamic | no | M1 done |
| `/admin/categories` | Admin console | WF-065 | workspace:admin + `admin.categories.manage` | Super Admin, Moderator | dynamic | no | M1 done |
| `/admin/categories/hs-codes` | Admin console | WF-066 | workspace:admin + `admin.categories.manage`; flag `FF_HS_CODE_MAPPING` | Super Admin, Moderator | dynamic | no | M1 done |
| `/admin/settings/verification` | Admin console | WF-090 (automated flagging rules) | workspace:admin + `admin.settings.verification` | Super Admin, Verification (Moderator, Support and Finance are denied) | dynamic | no | M1 done |
| `/admin/[...rest]` | Admin console | WF-122 (in-console 404) | workspace:admin | staff | dynamic | no | M0 done |
| `/support/sign-in` | Support console | WF-076 (+ WF-057 2FA step) | public | staff | dynamic | no | M0 done |
| `/support` | Support console | WF-110, 115 (console shell); WF-077 agent dashboard since M5 (see "M5 pages") | workspace:support (staff + TOTP) | staff (`console.support.access`); dashboard Super Admin, Support (`support.dashboard.view`), other staff go to the ticket queue | dynamic | no | M0 shell; M5 dashboard (T5-17) |
| `/supplier/settings` | Supplier portal | redirects to `/supplier/settings/profile` | workspace:supplier | all six supplier roles | M5 built (T5-18) |
| `/support/[...rest]` | Support console | WF-122 | workspace:support | staff | dynamic | no | M0 done |
| `/legal/verification-criteria` | Marketplace | WF-089 | public (VPOL-01); read-only, "Edit Policy" not built (B-53) | all | dynamic | yes (production) | M1 done |
| `/legal/[doc]` | Marketplace | footer policy links (spec 03); no WF-ID | public; unknown doc → 404 | all | dynamic | yes (production) | M0; texts are D-19 drafts marked "DRAFT – not legal advice" |
| `/help` | Marketplace | WF-030 Help Center (HELP-01 search, categories, FAQ, contact support) | public | all | dynamic | yes (production); search, category and cursor views `noindex, follow` | M2 built; WF Done (bb1faae QA gate) |
| `/search` | Marketplace | WF-003 grid, WF-004 `view=list`, WF-113 "See all" target; `type=products\|suppliers`; recently viewed strip and Save This Search (`FF_SAVED_SEARCHES`) for buyers | public | all | dynamic | no (`noindex, follow`, canonical `/search?q=&type=`) | M2 built; WF Done (bb1faae QA gate) |
| `/c/[category]/[[...sub]]` | Marketplace | WF-002 category landing (root and sub-categories; hidden or unknown → 404) | public | all | dynamic | yes; filtered and past-the-end views `noindex, follow` with the bare canonical | M2 built; WF in_progress (pending T2-34 gate) |
| `/p/[slugId]` | Marketplace | WF-006 product detail, WF-007 sticky action bar below 768 px; unavailable → 404 with alternatives (BR-DISC-04); suspended supplier → notice, `noindex` | public (save and inquiry need a buyer session; guests resume after sign-in, BR-AUTH-16) | all | dynamic | yes (available products) | WF-006 in_progress (pending T2-34 gate), WF-007 Done (bb1faae QA gate) |
| `/suppliers` | Marketplace | WF-008 supplier discovery | public | all | dynamic | yes; filtered views `noindex, follow` | M2 built; WF in_progress (pending T2-34 gate) |
| `/suppliers/featured` | Marketplace | WF-011 featured and trending suppliers | public; flag `FF_FEATURED_SUPPLIERS_HUB` (404 while off) | all | dynamic | yes; `?category=` `noindex, follow` | M2 built; WF Done (bb1faae QA gate) |
| `/s/[slugId]` | Marketplace | WF-009 supplier profile (contact block for signed-in buyers only, BR-ACC-10; unverified → grey notice, `noindex`; suspended → 404) | public | all | dynamic | yes (listable suppliers) | M2 built; WF in_progress (pending T2-34 gate) |
| `/collections/[slug]` | Marketplace | WF-010 featured collection (+ more collections; draft or out-of-window → 404) | public; flag `FF_COLLECTIONS` (404 while off) | all | dynamic | yes; past-the-end and currency views `noindex, follow` | M2 built; WF in_progress (pending T2-34 gate) |
| `/help/[article]` | Marketplace | WF-030 help article (DRAFT label) | public; drafts, archived and unknown slugs → 404 | all | dynamic | yes (production; see KNOWN_ISSUES SEO-17) | M2 built; WF Done (bb1faae QA gate) |
| `/about` | Marketplace | WF-129 About Us (DRAFT, D-19) | public | all | dynamic | yes (production) | M2 built; WF Done (bb1faae QA gate) |
| `/contact` | Marketplace | WF-130 Contact Us (labelled placeholder details, D-18); form only with `FF_CONTACT_FORM_TICKETS` (off) | public | all | dynamic | yes (production) | M2 built; WF Done (bb1faae QA gate) |
| `/how-it-works`, `/trade-assurance`, `/sell` | Marketplace | spec 03 §A info pages, no WF-ID (DRAFT, B-35 / D-19) | public | all | dynamic | yes (production) | M2 built; covered by e2e/marketplace/wf-129-130-content.spec.ts |
| `/buyer/saved` | Buyer portal | WF-012 `?tab=products\|suppliers` (sort Recently Saved / Price: Low to High), WF-013 `?tab=searches` (`FF_SAVED_SEARCHES`) | workspace:buyer | buyer owner, manager, viewer | dynamic | no | M2 built; WF-012, WF-013 Done (bb1faae QA gate) |
| `/buyer/recent` | Buyer portal | recently viewed (spec-only, F-DISC-15; RECV-01) | workspace:buyer | buyer owner, manager, viewer | dynamic | no | M2 built (journey J1 and permission matrix) |
| `/buyer/settings` | Buyer portal | redirects to `/buyer/settings/profile` | workspace:buyer | buyer roles | dynamic | no | M2 built |
| `/buyer/settings/{profile,company,addresses,team,security,notifications,region}` | Buyer portal | WF-029 (company, addresses, team: Owner edits, Manager and Viewer read-only) | workspace:buyer | buyer owner, manager, viewer | dynamic | no | M2 built; WF Done (bb1faae QA gate) |
| `/buyer/support`, `/buyer/support/new`, `/buyer/support/[ticketId]` | Buyer portal | WF-030 my tickets: list, create, detail and reply (RTKT-01..04); another user's ticket → 404 | workspace:buyer | buyer owner, manager, viewer | dynamic | no | M2 built; WF Done (bb1faae QA gate) |
| `/sitemap.xml`, `/sitemaps/[file]` | System | sitemap index and segments (static, categories, products-n, suppliers-n, help, collections), BR-MKT-06, ADR-007 §7 | public | — | dynamic | — | M2 built |
| `/og-image.png` | System | default Open Graph image (SEO-06) | public | — | static | — | M2 built |
| `/maintenance` | System | WF-124 | public | all | dynamic (CFG-01 maintenance) | no | M0 done |
| any unknown path (`not-found.tsx`) | System | WF-122 | public | all | — | no (HTTP 404) | M0 done |
| error boundary (`error.tsx`, `global-error.tsx`) | System | WF-123 | — | all | — | — | M0 done |
| `/__styleguide` | Style guide | WF-125 | public; 404 when `APP_ENV=production` | all | dynamic | no | M0 done |
| `/__styleguide/components` | Style guide | WF-126, WF-117–121 | public; 404 in production | all | dynamic | no | M0 done |
| `/__styleguide/tables` | Style guide | WF-127 | public; 404 in production | all | dynamic | no | M0 done |
| `/__styleguide/skeletons` | Style guide | WF-128 | public; 404 in production | all | dynamic | no | M0 done |
| `/__styleguide/records` | Style guide | T1-06, T1-07 (M1 shared components: StatusTimeline, ConflictBanner, DocumentChecklist, FieldDiff, RichTextEditor, MediaGalleryEditor, TreeEditor) | public; 404 in production | all | dynamic | no | M1 done |
| `/__test/error` | Test only | WF-123 (forced error) | exists only when `APP_ENV` is `test` or `development` (404 otherwise) | — | dynamic | no | M0 done |
| `/robots.txt` | System | — | public | — | dynamic | — | `Disallow: /` when noindex |

The style-guide folders are named `%5F%5Fstyleguide` and `%5F%5Ftest` on disk; the URLs are `/__styleguide` and `/__test`. Layouts: `(marketplace)/layout.tsx` (header, mega menu, search, footer), `auth/layout.tsx` (`noindex`), `buyer/`, `supplier/`, `admin/(console)/` and `support/(console)/layout.tsx` (guards + shells).

### M4 pages (planned 2 Dec 2026 in T4-01; every route below exists in the tree, checked 4 Dec 2026 in T5-29)
Source: `docs/reviews/M4/scope.md` §1 and "CTO decisions (2 Dec 2026)", `docs/WIREFRAME_INVENTORY.md`, the T4-02 / T4-03 contract. The rows keep their planning columns: "Auth (planned)" matches the built pages, and "Task" is the task that built the page. `FF_RELEASE_M4_ORDERS` was removed in T5-00 (`c028b01`), so these pages are always linked.

| Route | App | WF-IDs | Auth (planned) | Roles | Task |
|---|---|---|---|---|---|
| `/buyer` | Buyer portal | WF-024 dashboard (replaces the M2 placeholder; BDASH-01) | workspace:buyer + `buyer.orders.view` | buyer owner, manager, viewer | T4-24 |
| `/buyer/orders/new` (`?from=cart`, `?step=review`, `?step=confirm`) | Buyer portal | WF-020, WF-021, WF-022 (tracking-only, D-01): **spec-only step shell**, one route with three steps; the company's Draft orders per supplier are the cart (M4 CTO D6) | workspace:buyer + `buyer.orders.place` | buyer owner, manager | T4-23 |
| `/buyer/orders/[orderId]/confirmation` | Buyer portal | WF-023 | workspace:buyer + `buyer.orders.view` | buyer owner, manager, viewer | T4-23 |
| `/buyer/orders` | Buyer portal | WF-025 | workspace:buyer + `buyer.orders.view` | buyer owner, manager, viewer | T4-25 |
| `/buyer/orders/[orderId]` | Buyer portal | WF-026; WF-095 confirm-delivery view (from In Transit or Delivered, M4 CTO D2) | workspace:buyer + `buyer.orders.view` (actions: `buyer.orders.place`, `buyer.orders.confirm_delivery`) | view owner, manager, viewer; act owner, manager | T4-26 |
| `/buyer/shipments` | Buyer portal | **spec-only list** (WF-027 "All Shipments" panel; BSHP-03): the buyer sidebar "Shipments" target, so no nav link 404s (M4 CTO D9) | workspace:buyer + `buyer.shipments.view` | buyer owner, manager, viewer | T4-27 |
| `/buyer/shipments/[shipmentId]` | Buyer portal | WF-027 (remind supplier: `buyer.orders.place`) | workspace:buyer + `buyer.shipments.view` | view owner, manager, viewer; remind / confirm owner, manager | T4-27 |
| `/supplier/orders` | Supplier portal | WF-049 | workspace:supplier + `supplier.orders.view` | all six supplier roles | T4-28 |
| `/supplier/orders/[orderId]` | Supplier portal | WF-050 | workspace:supplier + `supplier.orders.view` | all six (actions per ROLES_AND_PERMISSIONS "M4 endpoint keys") | T4-29 |
| `/supplier/shipments` | Supplier portal | WF-051 | workspace:supplier + `supplier.shipments.view` | all six (write owner, manager, logistics) | T4-30 |
| `/supplier/shipments/[shipmentId]` | Supplier portal | WF-052 (manual, D-02) | workspace:supplier + `supplier.shipments.view` | all six (write owner, manager, logistics) | T4-31 |
| `/supplier/inquiries/[inquiryId]` (existing page) | Supplier portal | WF-045 gains the **spec-only** Convert-to-order drawer (WF-121 pattern; SINQ-08, M4 CTO D7) and the SINQ-13 assignee picker (T4-F3) | as today + `supplier.inquiries.write` for the drawer | owner, manager, sales | T4-32, T4-F3 |
| `/admin/orders` | Admin console | WF-068 | workspace:admin + `admin.orders.view` | all seven staff roles | T4-33 |
| `/admin/orders/lifecycle` | Admin console | WF-091 | workspace:admin + `admin.orders.view` | all seven staff roles | T4-33 |
| `/admin/orders/[orderId]` | Admin console | WF-069 | workspace:admin + `admin.orders.view` | all seven (interventions super_admin, operations; hold + disputes) | T4-34 |
| `/admin/shipments` | Admin console | WF-070 | workspace:admin + `admin.shipments.view` | super_admin, operations, finance, disputes, support | T4-35 |
| `/admin/shipments/[shipmentId]` | Admin console | WF-098 (with FF_SHIPMENT_INCIDENTS off: shipment detail; mark delivered with staff-only evidence) | workspace:admin + `admin.shipments.view` | view as WF-070; manage super_admin, operations | T4-35 |

`/admin/settings/orders` was added in M5 (F-ADM-33, see "M5 pages").

M5 added entry points on these built M4 screens (T5-19, `d2ab93c`): WF-026 "Report a problem", invoices and the dispute link; WF-050 "Report issue" and "View settlement"; WF-069 linked tickets and disputes.

### M5 pages (built; synced from the route tree 4 Dec 2026, T5-29)
Source: the `page.tsx` files under `apps/web/src/app` on `m5-money-trust-support` at T5-29, checked against `docs/reviews/M5/scope.md` §1 and §9 (CTO D1–D16). The release switch `FF_RELEASE_M5_MONEY_SUPPORT` ships on (`7d6a5fe`, T5-19), so every route below is linked from the shells (`f04d604`, `8636c28`). M6 removed the switch (T6-00, `b82534e`, `d10f252`), so these links are now unconditional. M6 adds no page route. The WF-123 forced-error page `/__test/error` is also served on staging, but only behind the test-support guard (`a9316ba`). `e2e/shell/nav-no-404.spec.ts` checks that every M5 nav link renders without a 404 or denial (`fa2e602`). D-10 screens render only with their flag on: FF_SLA_ESCALATION_RULES (`/support/sla` rules), FF_KB_EDITOR (`/support/kb/new` and edit) and FF_SUPPORT_SETTINGS (`/support/settings`); these flags are on in staging. Rendering is dynamic and nothing here is indexable.

| Route | App | WF-IDs | Auth | Roles | Status |
|---|---|---|---|---|---|
| `/buyer/invoices` | Buyer portal | WF-028 (invoice status hidden, B-98; receipts hidden, B-19) | workspace:buyer + `buyer.finance.view` | buyer owner, manager, viewer | M5 built (T5-15); WF Done (gate T5-30 pending) |
| `/buyer/orders/[orderId]/dispute` | Buyer portal | WF-105 intake, then the case view once opened (M5 CTO D7) | workspace:buyer + `buyer.disputes.manage` | buyer owner, manager | M5 built (T5-16); WF Done (gate T5-30 pending) |
| `/buyer/notifications` | Buyer portal | **spec-only** (03 §C; WF-114 panel pattern; NTF-01 `type` filter, M5 CTO D10) | workspace:buyer | all buyer roles (own account) | M5 built (T5-18); WF Done (gate T5-30 pending) |
| `/supplier/finance` (+ `/settlements/[settlementId]`, `/invoices`) | Supplier portal | WF-053 | workspace:supplier + `supplier.finance.view` (others: "Finance is restricted", BR-FIN-20) | owner, manager, finance | M5 built (T5-15); WF Done (gate T5-30 pending) |
| `/supplier/finance/payouts` | Supplier portal | WF-054 (tracking-only, D-03: history, no request form) | workspace:supplier + `supplier.finance.view` | owner, manager, finance | M5 built (T5-15); WF Done (gate T5-30 pending) |
| `/supplier/orders/[orderId]/dispute` | Supplier portal | WF-105 (open owner, manager; respond + sales, logistics; view + finance) | workspace:supplier + `supplier.disputes.view` | per M5 endpoint keys | M5 built (T5-16); WF Done (gate T5-30 pending) |
| `/supplier/notifications` | Supplier portal | WF-055 (05 §13 type filter) | workspace:supplier | all six supplier roles (own account) | M5 built (T5-18); WF Done (gate T5-30 pending) |
| `/supplier/settings/{notifications,profile,security}` | Supplier portal | WF-055 (preferences; F-SUP-09 profile, security as `/buyer/settings/security`; SMS "later", BR-NOT-16) | workspace:supplier | all six supplier roles (own account) | M5 built (T5-18); WF Done (gate T5-30 pending) |
| `/supplier/support` (+ `/[ticketId]`) | Supplier portal | **spec-only** (03 §D, 07 Create ticket; F-SUP-08, RTKT-01…04) | workspace:supplier (RTKT-01…04, own tickets only: SELF, as `/buyer/support`) | all six supplier roles | M5 built (T5-17); WF Done (gate T5-30 pending) |
| `/admin` | Admin console | WF-058 | workspace:admin + `admin.dashboard.view` | staff except Support (B-46) | M5 built (T5-18); WF Done (gate T5-30 pending) |
| `/admin/finance` (`?tab=operations`) | Admin console | WF-099 dashboard, WF-071 operations | workspace:admin + `admin.finance.view` | Super Admin, Finance | M5 built (T5-15); WF Done (gate T5-30 pending) |
| `/admin/finance/settlements` (+ `/[settlementId]`) | Admin console | WF-102 (reconciliation off, B-18); 03 §E settlements | workspace:admin + `admin.finance.view` | Super Admin, Finance | M5 built (T5-15); WF Done (gate T5-30 pending) |
| `/admin/finance/invoices` (+ `/[invoiceId]`) | Admin console | WF-100, WF-101 | workspace:admin + `admin.finance.view` | Super Admin, Finance | M5 built (T5-15); WF Done (gate T5-30 pending) |
| `/admin/finance/exceptions` | Admin console | **spec-only** (03 §E, 06 §11; STL-09, C5-1 rows) | workspace:admin + `admin.finance.view` | Super Admin, Finance | M5 built (T5-15); WF Done (gate T5-30 pending) |
| `/admin/disputes` (`?view=board`) | Admin console | WF-072 = WF-106 (D-13) | workspace:admin + `admin.disputes.view` | Super Admin, Disputes, Operations, Finance, Support | M5 built (T5-16); WF Done (gate T5-30 pending) |
| `/admin/disputes/[disputeId]` (`?tab=mediation`, `?tab=resolution`) | Admin console | WF-073 = WF-107, WF-108, WF-109 | workspace:admin + `admin.disputes.view` (actions `admin.disputes.manage`) | view as above; act Super Admin, Disputes | M5 built (T5-16); WF Done (gate T5-30 pending) |
| `/admin/audit` | Admin console | WF-074 | workspace:admin + `admin.audit.view` | Super Admin, Operations, Finance, Disputes; Verification, Moderator own area | M5 built (T5-18); WF Done (gate T5-30 pending) |
| `/admin/settings` (index + layout) | Admin console | **spec-only** (03 §E sections) | workspace:admin | staff with any `admin.settings.*` key | M5 built (T5-18); WF Done (gate T5-30 pending) |
| `/admin/settings/system` | Admin console | WF-075 | workspace:admin + `admin.settings.system` | Super Admin | M5 built (T5-18); WF Done (gate T5-30 pending) |
| `/admin/settings/currency` | Admin console | WF-103 | workspace:admin + `admin.settings.fx_rates` | Super Admin, Finance | M5 built (T5-15); WF Done (gate T5-30 pending) |
| `/admin/settings/{roles,notifications,marketplace,orders,security}` | Admin console | **spec-only** (03 §E, 06 §14; F-ADM-33; ROLE-01…04, NTPL-01/02, SET-01/02) | workspace:admin + the section's `admin.settings.*` key | per "Settings ownership" | M5 built (T5-18); WF Done (gate T5-30 pending) |
| `/support` | Support console | WF-077 | workspace:support + `support.dashboard.view` | Super Admin, Support | M5 built (T5-17); WF Done (gate T5-30 pending) |
| `/support/tickets` (`?view=…`, `?view=queue`) | Support console | WF-078, WF-080 | workspace:support + `support.tickets.view` | all staff (verification, moderator category-scoped) | M5 built (T5-17); WF Done (gate T5-30 pending) |
| `/support/tickets/[ticketId]` | Support console | WF-079 | workspace:support + `support.tickets.view` | as above | M5 built (T5-17); WF Done (gate T5-30 pending) |
| `/support/tickets/new` | Support console | **spec-only** (07 Create ticket; F-SUPP-10, TKT-03) | workspace:support + `support.tickets.manage` | Super Admin, Support | M5 built (T5-17); WF Done (gate T5-30 pending) |
| `/support/search` | Support console | **spec-only** (07 Customer lookup; F-SUPP-11, TKT-14) | workspace:support + `support.lookup` | Super Admin, Support | M5 built (T5-17); WF Done (gate T5-30 pending) |
| `/support/sla` | Support console | WF-081 (flag: FF_SLA_ESCALATION_RULES, D-10) | workspace:support; SLA-01/02 Super Admin, Support (key set by the T5-03 contract; rules `support.settings.manage`) | Super Admin, Support | M5 built (T5-17); WF Done (gate T5-30 pending) |
| `/support/kb` (+ `/[article]`) | Support console | WF-082 | workspace:support + `support.kb.view` | all staff | M5 built (T5-17); WF Done (gate T5-30 pending) |
| `/support/kb/new`, `/support/kb/[article]` edit | Support console | WF-083 (flag: FF_KB_EDITOR, D-10) | workspace:support + `support.kb.manage` | Super Admin, Support | M5 built (T5-17); WF Done (gate T5-30 pending) |
| `/support/settings` | Support console | WF-084 (flag: FF_SUPPORT_SETTINGS, D-10) | workspace:support + `support.settings.manage` | Super Admin | M5 built (T5-17); WF Done (gate T5-30 pending) |
| `/supplier/support/new` | Supplier portal | **spec-only** (RTKT-02 create, as `/buyer/support/new`; read-only during view-as, `51a45a7`) | workspace:supplier + `support.tickets.own` | all six supplier roles | M5 built (T5-17) |
| `/support/[...rest]` | Support console | any unknown support path → `notFound()` inside the console shell | workspace:support | staff | M5 built (T5-17) |
| `/__styleguide/money-trust` | Style guide | T5-14 M5 `packages/ui` components (SettlementStatusBadge, DisputeStatusBadge, TicketStatusBadge, SlaIndicator, MaskedAmount, TwoPersonApprovalBanner, EvidenceGallery, CaseThread, QueueBoard and others) | public; 404 in production | all | M5 built (`1b1f569`) |

## API route handlers
API IDs are defined in `docs/API_INVENTORY.md` and `docs/api/openapi.yaml`. "Auth" is the `route()` wrapper's `auth` mode. `user` endpoints also apply ownership checks, and another tenant's resource returns 404.

| Method | Route | API ID | Auth | WF-IDs | Milestone | Status |
|---|---|---|---|---|---|---|
| GET | `/api/health` | HLTH-01 | public | WF-123, WF-124 | M0 | done |
| GET, POST | `/api/auth/[...all]` | AUTH-01 … AUTH-11 (Better Auth subset: sign-up, sign-in, sign-out, get-session, email OTP send/verify, request/reset password, 2FA enable, verify TOTP, verify backup code); M2 adds AUTH-12 change-password, AUTH-13 list-sessions, AUTH-14 revoke-session, AUTH-15 two-factor/disable (never staff) for WF-029 | public / session per endpoint; staff without TOTP limited to enrolment and verification | WF-131, 132, 056, 057, 076, 115 | M0 | done |
| GET | `/api/v1/config` | CFG-01 | public | WF-110, 120, 124, 132 | M0 | done |
| GET | `/api/v1/categories` | CAT-01 | public | WF-110, 112 | M0 | done |
| GET | `/api/v1/me` | ME-01 | user (staff without TOTP allowed; reports `two_factor_required`) | WF-110, 111, 114, 115, 131 | M0 | done |
| PATCH | `/api/v1/me` | ME-03 | user (only the caller; `units` refused, KNOWN_ISSUES R-6) | WF-029 | M2 | done |
| PUT | `/api/v1/me/active-workspace` | ME-02 | user | WF-115 | M0 | done |
| POST | `/api/v1/onboarding/buyer` | ONB-01 | user | WF-132 | M0 | done |
| POST | `/api/v1/uploads` | UPL-01 | user | WF-120 | M0 | done |
| GET | `/api/v1/uploads` | UPL-03 | user | WF-120 | M0 | done |
| GET | `/api/v1/uploads/[uploadId]` | UPL-04 | user (owner or same company) | WF-120 | M0 | done |
| DELETE | `/api/v1/uploads/[uploadId]` | UPL-06 | user (owner or same company; unattached only) | WF-120 | M0 | done |
| POST | `/api/v1/uploads/[uploadId]/complete` | UPL-02 | user (owner or same company) | WF-120 | M0 | done |
| GET | `/api/v1/uploads/[uploadId]/content` | UPL-05 | user (owner or same company); 302 to a 5-minute URL; private access audited | WF-120 | M0 | done |
| PUT | `/api/v1/uploads/[uploadId]/local-content` | UPL-07 | upload-bound HMAC client token; development and test only (404 in production) | WF-120 | M0 | done |
| GET | `/api/v1/uploads/[uploadId]/local-content` | UPL-08 | signed GET token from UPL-05; development and test only | WF-120 | M0 | done |
| GET | `/api/v1/files/[uploadId]` | UPL-09 | public; only `visibility=public` and ready/attached files | WF-120 | M0 | done |
| GET | `/api/v1/notifications` | NTF-01 | user (own notifications only) | WF-114 | M0 | done |
| GET | `/api/v1/notifications/unread-count` | NTF-02 | user | WF-110, 114 | M0 | done |
| POST | `/api/v1/notifications/[notificationId]/read` | NTF-03 | user (another user's → 404) | WF-114 | M0 | done |
| POST | `/api/v1/notifications/read-all` | NTF-04 | user | WF-114 | M0 | done |
| any | `/api/[...path]` | — | public | — | M0 | done: JSON `404 NOT_FOUND` for every method on an `/api` path that matches no route |

### M1 API route handlers (116 operations)
Generated from `docs/api/openapi.yaml` (`x-milestone: M1`). "Key" is `x-permission`; staff keys also need a 2FA-verified session, and every customer key is scoped to the active company (404 for another company's record). "Scope" and "Status" are the `docs/API_INVENTORY.md` columns: `proposed` endpoints sit behind a named flag, `test-only` endpoints are the non-production harness. Path parameters are written `{id}` as in the contract; on disk they are `[id]` folders.

| Method | Route | API ID | Key; flag | WF-IDs | Scope | Status |
|---|---|---|---|---|---|---|
| POST | `/api/v1/onboarding/supplier` | SONB-01 | none (any signed-in user with a verified email) | WF-031 | in | done |
| GET | `/api/v1/onboarding/supplier` | SONB-02 | supplier.company.legal.manage | WF-031, WF-032, WF-033 | in | done |
| PATCH | `/api/v1/onboarding/supplier` | SONB-03 | supplier.company.legal.manage | WF-031, WF-032, WF-033 | in | done |
| POST | `/api/v1/onboarding/supplier/complete` | SONB-04 | supplier.company.legal.manage | WF-033 | in | done |
| GET | `/api/v1/supplier/company` | SUP-01 | supplier.company.view | WF-036, WF-035 | in | done |
| PATCH | `/api/v1/supplier/company` | SUP-02 | supplier.company.edit (+ supplier.company.legal.manage for legal fields) | WF-036 | in | done |
| GET | `/api/v1/supplier/company/bank-account` | SUP-03 | supplier.bank.manage | WF-032, WF-053 | in | done |
| PUT | `/api/v1/supplier/company/bank-account` | SUP-04 | supplier.bank.manage | WF-032 | in | done |
| GET | `/api/v1/supplier/dashboard` | SUP-05 | supplier.company.view (finance tiles: supplier.finance.view) | WF-035 | in | done |
| GET | `/api/v1/supplier/team` | TEAM-01 | supplier.team.manage | WF-037 | in | done |
| POST | `/api/v1/supplier/team/invitations` | TEAM-02 | supplier.team.manage | WF-037 | in | done |
| PATCH | `/api/v1/supplier/team/members/{membershipId}` | TEAM-03 | supplier.team.manage | WF-037 | in | done |
| DELETE | `/api/v1/supplier/team/members/{membershipId}` | TEAM-04 | supplier.team.manage | WF-037 | in | done |
| DELETE | `/api/v1/supplier/team/invitations/{invitationId}` | TEAM-05 | supplier.team.manage | WF-037 | in | done |
| POST | `/api/v1/invitations/accept` | TEAM-06 | none (signed-in invitee; invitation token) | WF-037, WF-029, WF-059 | in | done |
| POST | `/api/v1/supplier/team/invitations/{invitationId}/resend` | TEAM-07 | supplier.team.manage | WF-037 | in | done |
| POST | `/api/v1/invitations/lookup` | TEAM-08 | none (public; invitation token) | WF-037, WF-059, WF-131 | in | done |
| POST | `/api/v1/invitations/register` | TEAM-09 | none (public; invitation token) | WF-037, WF-059, WF-131, WF-132 | in | done |
| GET | `/api/v1/supplier/verification` | VER-01 | supplier.verification.view | WF-034, WF-087 | in | done |
| POST | `/api/v1/supplier/verification/documents` | VER-02 | supplier.verification.documents.write | WF-034, WF-032 | in | done |
| PUT | `/api/v1/supplier/verification/documents/{documentId}` | VER-03 | supplier.verification.documents.write | WF-034, WF-087 | in | done |
| DELETE | `/api/v1/supplier/verification/documents/{documentId}` | VER-04 | supplier.verification.documents.write | WF-034 | in | done |
| POST | `/api/v1/supplier/verification/submit` | VER-05 | supplier.verification.submit | WF-034, WF-087 | in | done |
| GET | `/api/v1/verification/criteria` | VPOL-01 | public.catalog.view | WF-089, WF-034 | in | done |
| GET | `/api/v1/categories/{categoryKey}` | CAT-02 | public.catalog.view | WF-040, WF-041, WF-002 | in | done |
| GET | `/api/v1/admin/hs-codes` | HS-01 | admin.categories.manage; flag `FF_HS_CODE_MAPPING` | WF-066 | proposed | done |
| POST | `/api/v1/admin/hs-codes` | HS-02 | admin.categories.manage; flag `FF_HS_CODE_MAPPING` | WF-066 | proposed | done |
| PATCH | `/api/v1/admin/hs-codes/{hsCodeId}` | HS-03 | admin.categories.manage; flag `FF_HS_CODE_MAPPING` | WF-066 | proposed | done |
| DELETE | `/api/v1/admin/hs-codes/{hsCodeId}` | HS-04 | admin.categories.manage; flag `FF_HS_CODE_MAPPING` | WF-066 | proposed | done |
| PUT | `/api/v1/admin/categories/{categoryId}/hs-codes` | HS-05 | admin.categories.manage; flag `FF_HS_CODE_MAPPING` | WF-066 | proposed | done |
| GET | `/api/v1/hs-codes` | HS-06 | supplier.products.view; flag `FF_HS_CODE_MAPPING` | WF-040, WF-041, WF-066 | proposed | done |
| POST | `/api/v1/admin/hs-codes/import` | HS-07 | admin.categories.manage; flag `FF_HS_CODE_MAPPING` | WF-066 | proposed | done |
| GET | `/api/v1/supplier/products` | PRD-01 | supplier.products.view | WF-038 | in | done |
| POST | `/api/v1/supplier/products` | PRD-02 | supplier.products.write | WF-040 | in | done |
| GET | `/api/v1/supplier/products/{productId}` | PRD-03 | supplier.products.view | WF-039, WF-041 | in | done |
| PATCH | `/api/v1/supplier/products/{productId}` | PRD-04 | supplier.products.write | WF-041 | in | done |
| POST | `/api/v1/supplier/products/{productId}/submit` | PRD-05 | supplier.products.write | WF-040, WF-041, WF-038 | in | done |
| POST | `/api/v1/supplier/products/{productId}/archive` | PRD-06 | supplier.products.manage | WF-038, WF-039 | in | done |
| POST | `/api/v1/supplier/products/{productId}/unarchive` | PRD-07 | supplier.products.manage | WF-038 | in | done |
| DELETE | `/api/v1/supplier/products/{productId}` | PRD-08 | supplier.products.manage | WF-038 | in | done |
| POST | `/api/v1/supplier/products/{productId}/duplicate` | PRD-09 | supplier.products.write | WF-038 | in | done |
| GET | `/api/v1/supplier/products/{productId}/history` | PRD-10 | supplier.products.view | WF-039, WF-038 | in | done |
| POST | `/api/v1/supplier/products/bulk` | PRD-11 | supplier.products.manage | WF-038 | in | done |
| POST | `/api/v1/supplier/product-imports` | PRD-12 | supplier.products.manage; flag `FF_PRODUCT_CSV_IMPORT` | WF-042 | proposed | done |
| GET | `/api/v1/supplier/product-imports/{importId}` | PRD-13 | supplier.products.manage; flag `FF_PRODUCT_CSV_IMPORT` | WF-042 | proposed | done |
| POST | `/api/v1/supplier/product-imports/{importId}/commit` | PRD-14 | supplier.products.manage; flag `FF_PRODUCT_CSV_IMPORT` | WF-042 | proposed | done |
| GET | `/api/v1/supplier/product-import-template` | PRD-15 | supplier.products.manage; flag `FF_PRODUCT_CSV_IMPORT` | WF-042 | proposed | done |
| POST | `/api/v1/supplier/products/{productId}/appeals` | PRD-16 | supplier.products.write; flag `FF_MODERATION_APPEALS` | WF-043 | proposed | done |
| GET | `/api/v1/admin/users` | AUSR-01 | admin.users.view | WF-059 | in | done |
| GET | `/api/v1/admin/users/{userId}` | AUSR-02 | admin.users.view | WF-060 | in | done |
| POST | `/api/v1/admin/users/{userId}/suspend` | AUSR-03 | admin.users.suspend (staff targets: + admin.staff.manage) | WF-060, WF-059 | in | done |
| POST | `/api/v1/admin/users/{userId}/reactivate` | AUSR-04 | admin.users.suspend (deactivated staff: admin.staff.manage) | WF-060 | in | done |
| POST | `/api/v1/admin/users/{userId}/reset-access` | AUSR-05 | admin.users.reset_access or admin.users.send_reset_link (Support) | WF-060 | in | done |
| PUT | `/api/v1/admin/users/{userId}/staff-roles` | AUSR-06 | admin.staff.manage | WF-060 | in | done |
| GET | `/api/v1/admin/users/export` | AUSR-07 | admin.users.export | WF-059 | in | done |
| POST | `/api/v1/admin/users/bulk-suspend` | AUSR-08 | admin.users.suspend | WF-059 | in | done |
| POST | `/api/v1/admin/staff-invitations` | AUSR-09 | admin.staff.manage | WF-059 | in | done |
| POST | `/api/v1/admin/users/{userId}/deactivate` | AUSR-10 | admin.staff.manage | WF-059, WF-060 | in | done |
| GET | `/api/v1/admin/staff-invitations` | AUSR-11 | admin.staff.manage | WF-059 | in | done |
| DELETE | `/api/v1/admin/staff-invitations/{invitationId}` | AUSR-12 | admin.staff.manage | WF-059 | in | done |
| POST | `/api/v1/admin/staff-invitations/{invitationId}/resend` | AUSR-13 | admin.staff.manage | WF-059 | in | done |
| POST | `/api/v1/admin/impersonation` | IMP-01 | admin.users.impersonate | WF-060 | in | done |
| GET | `/api/v1/admin/impersonation` | IMP-02 | admin.users.impersonate | WF-060, WF-115 | in | done |
| DELETE | `/api/v1/admin/impersonation` | IMP-03 | admin.users.impersonate | WF-060 | in | done |
| GET | `/api/v1/admin/suppliers` | ASUP-01 | admin.suppliers.view | WF-061 | in | done |
| GET | `/api/v1/admin/suppliers/{supplierId}` | ASUP-02 | admin.suppliers.view (bank last4: admin.finance.amounts.view) | WF-061, WF-062 | in | done |
| POST | `/api/v1/admin/suppliers/{supplierId}/suspend` | ASUP-03 | admin.suppliers.decide | WF-061 | in | done |
| POST | `/api/v1/admin/suppliers/{supplierId}/reactivate` | ASUP-04 | admin.suppliers.decide | WF-061 | in | done |
| PUT | `/api/v1/admin/suppliers/{supplierId}/verification-level` | ASUP-05 | admin.suppliers.decide | WF-061, WF-086 | in | done |
| GET | `/api/v1/admin/suppliers/{supplierId}/notes` | ASUP-06 | admin.suppliers.view | WF-061 | in | done |
| POST | `/api/v1/admin/suppliers/{supplierId}/notes` | ASUP-07 | admin.suppliers.decide | WF-061 | in | done |
| GET | `/api/v1/admin/suppliers/{supplierId}/activity` | ASUP-08 | admin.suppliers.view | WF-061 | in | done |
| GET | `/api/v1/admin/suppliers/export` | ASUP-09 | admin.users.export; flag `FF_EXTRA_EXPORTS` | WF-061 | proposed | done |
| GET | `/api/v1/admin/verification/dashboard` | VCASE-01 | admin.verification.view | WF-085 | in | done |
| GET | `/api/v1/admin/verification/cases` | VCASE-02 | admin.verification.view | WF-085, WF-062 | in | done |
| GET | `/api/v1/admin/verification/cases/{caseId}` | VCASE-03 | admin.verification.view | WF-062, WF-086 | in | done |
| POST | `/api/v1/admin/verification/cases/{caseId}/assign` | VCASE-04 | admin.verification.review | WF-062, WF-086 | in | done |
| POST | `/api/v1/admin/verification/cases/{caseId}/documents/{documentId}/decision` | VCASE-05 | admin.verification.review | WF-062, WF-086 | in | done |
| POST | `/api/v1/admin/verification/cases/{caseId}/request-info` | VCASE-06 | admin.verification.review | WF-062, WF-086, WF-061 | in | done |
| POST | `/api/v1/admin/verification/cases/{caseId}/approve` | VCASE-07 | admin.verification.review | WF-062, WF-086, WF-061 | in | done |
| POST | `/api/v1/admin/verification/cases/{caseId}/reject` | VCASE-08 | admin.verification.review | WF-062, WF-086, WF-061 | in | done |
| POST | `/api/v1/admin/verification/cases/{caseId}/escalate` | VCASE-09 | admin.verification.review | WF-062, WF-086 | in | done |
| POST | `/api/v1/admin/verification/cases/{caseId}/notes` | VCASE-10 | admin.verification.review | WF-086 | in | done |
| GET | `/api/v1/admin/verification/cases/{caseId}/history` | VCASE-11 | admin.verification.view | WF-062, WF-086, WF-088 | in | done |
| GET | `/api/v1/admin/verification/documents` | VCASE-12 | admin.verification.view | WF-085 | in | done |
| GET | `/api/v1/admin/verification/audit` | VCASE-13 | admin.verification.view | WF-088, WF-085 | in | done |
| GET | `/api/v1/admin/verification/audit/export` | VCASE-14 | admin.audit.export; flag `FF_EXTRA_EXPORTS` | WF-088 | proposed | done |
| GET | `/api/v1/admin/flag-rules` | FLAG-01 | admin.settings.verification | WF-090 | in | done |
| POST | `/api/v1/admin/flag-rules` | FLAG-02 | admin.settings.verification | WF-090 | in | done |
| PATCH | `/api/v1/admin/flag-rules/{ruleId}` | FLAG-03 | admin.settings.verification | WF-090 | in | done |
| DELETE | `/api/v1/admin/flag-rules/{ruleId}` | FLAG-04 | admin.settings.verification | WF-090 | in | done |
| POST | `/api/v1/admin/flag-rules/dry-run` | FLAG-05 | admin.settings.verification; flag `FF_FLAG_RULE_EXTRAS` | WF-090 | proposed | done |
| POST | `/api/v1/admin/flag-hits/{flagHitId}/resolve` | FLAG-06 | admin.moderation.decide (product hits) or admin.verification.review (supplier hits) | WF-064, WF-062, WF-086, WF-061 | in | done |
| GET | `/api/v1/admin/moderation/queue` | MOD-01 | admin.moderation.view | WF-063 | in | done |
| GET | `/api/v1/admin/moderation/products/{productId}` | MOD-02 | admin.moderation.view | WF-064 | in | done |
| POST | `/api/v1/admin/moderation/products/{productId}/approve` | MOD-03 | admin.moderation.decide | WF-064 | in | done |
| POST | `/api/v1/admin/moderation/products/{productId}/reject` | MOD-04 | admin.moderation.decide | WF-064 | in | done |
| POST | `/api/v1/admin/moderation/products/{productId}/request-changes` | MOD-05 | admin.moderation.decide | WF-064 | in | done |
| PUT | `/api/v1/admin/moderation/products/{productId}/category` | MOD-06 | admin.moderation.decide | WF-064 | in | done |
| PUT | `/api/v1/admin/moderation/products/{productId}/featured` | MOD-07 | admin.moderation.decide | WF-064 | in | done |
| GET | `/api/v1/admin/moderation/appeals` | MOD-08 | admin.moderation.view; flag `FF_MODERATION_APPEALS` | WF-043, WF-063 | proposed | done |
| POST | `/api/v1/admin/moderation/appeals/{appealId}/decide` | MOD-09 | admin.moderation.decide; flag `FF_MODERATION_APPEALS` | WF-043, WF-064 | proposed | done |
| GET | `/api/v1/admin/categories` | ACAT-01 | admin.categories.manage | WF-065 | in | done |
| POST | `/api/v1/admin/categories` | ACAT-02 | admin.categories.manage | WF-065 | in | done |
| PATCH | `/api/v1/admin/categories/{categoryId}` | ACAT-03 | admin.categories.manage | WF-065 | in | done |
| POST | `/api/v1/admin/categories/reorder` | ACAT-04 | admin.categories.manage | WF-065 | in | done |
| POST | `/api/v1/admin/categories/{categoryId}/merge` | ACAT-05 | admin.categories.manage | WF-065 | in | done |
| POST | `/api/v1/admin/categories/{categoryId}/archive` | ACAT-06 | admin.categories.manage | WF-065 | in | done |
| PUT | `/api/v1/admin/categories/{categoryId}/attributes` | ACAT-07 | admin.categories.manage | WF-065 | in | done |
| DELETE | `/api/v1/admin/categories/{categoryId}` | ACAT-08 | admin.categories.manage; flag `FF_CATEGORY_DELETE` | WF-065 | proposed | done |
| GET | `/api/v1/catalog/home` | CATL-01 | public | WF-001 | M2 | done |
| GET | `/api/v1/catalog/products` | CATL-02 | public (BR-DISC-05 public products only) | WF-002, 003, 004, 005, 113 | M2 | done |
| GET | `/api/v1/catalog/products/[productId]` | CATL-03 | public | WF-006, 007 | M2 | done |
| GET | `/api/v1/catalog/products/[productId]/related` | CATL-04 | public | WF-006 | M2 | done |
| GET | `/api/v1/catalog/suppliers` | CATL-05 | public | WF-008, 003, 113 | M2 | done |
| GET | `/api/v1/catalog/suppliers/[supplierId]` | CATL-06 | public; contact details only for signed-in buyers (BR-ACC-10) | WF-009 | M2 | done |
| GET | `/api/v1/catalog/suppliers/[supplierId]/products` | CATL-07 | public | WF-009 | M2 | done |
| GET | `/api/v1/catalog/collections` | CATL-10 | public; flag `FF_COLLECTIONS` | WF-010, 110 | M2 (proposed) | done |
| GET | `/api/v1/catalog/collections/[slug]` | CATL-08 | public; flag `FF_COLLECTIONS` | WF-010 | M2 (proposed) | done |
| GET | `/api/v1/catalog/featured-suppliers` | CATL-09 | public; flag `FF_FEATURED_SUPPLIERS_HUB` | WF-011 | M2 (proposed) | done |
| GET | `/api/v1/search/suggest` | SRCH-01 | public | WF-113, 110, 001 | M2 | done |
| GET | `/api/v1/fx-rates` | FX-01 | public | WF-110, 006, 029 | M2 | done |
| GET, POST | `/api/v1/me/saved-items` | SAVE-01, SAVE-02 | buyer owner, manager, viewer (own items) | WF-012, 005, 006, 009 | M2 | done |
| DELETE | `/api/v1/me/saved-items/[savedItemId]` | SAVE-03 | buyer roles; another user's → 404 | WF-012, 005, 006, 009 | M2 | done |
| GET, POST | `/api/v1/me/saved-searches` | SAVE-04, SAVE-05 | buyer roles (own searches); flag `FF_SAVED_SEARCHES` | WF-013, 003, 113 | M2 (proposed) | done |
| PATCH, DELETE | `/api/v1/me/saved-searches/[savedSearchId]` | SAVE-06, SAVE-07 | buyer roles; another user's → 404; flag `FF_SAVED_SEARCHES` | WF-013 | M2 (proposed) | done |
| GET, POST | `/api/v1/me/recently-viewed` | RECV-01, RECV-02 | buyer roles (own views) | WF-003, 004, 006 | M2 | done |
| GET, PUT | `/api/v1/me/notification-preferences` | NPREF-01, NPREF-02 | user (own matrix) | WF-029, 055 | M2 | done |
| GET, POST | `/api/v1/me/tickets` | RTKT-01, RTKT-02 | buyer and supplier roles (`support.tickets.own`); staff-only 403 | WF-030 | M2 | done |
| GET | `/api/v1/me/tickets/[ticketId]` | RTKT-03 | requester only (teammate → 404) | WF-030 | M2 | done |
| POST | `/api/v1/me/tickets/[ticketId]/messages` | RTKT-04 | requester only | WF-030 | M2 | done |
| GET, PATCH | `/api/v1/buyer/company` | BUY-01, BUY-02 | buyer roles (read); Owner (write, `version`) | WF-029 | M2 | done |
| GET, POST | `/api/v1/buyer/addresses` | BUY-03, BUY-04 | buyer roles (read); Owner (write) | WF-029 | M2 | done |
| PATCH, DELETE | `/api/v1/buyer/addresses/[addressId]` | BUY-05, BUY-06 | Owner; another company's → 404 | WF-029 | M2 | done |
| GET | `/api/v1/buyer/team` | BTEAM-01 | buyer roles | WF-029 | M2 | done |
| POST | `/api/v1/buyer/team/invitations` | BTEAM-02 | Owner | WF-029 | M2 | done |
| DELETE | `/api/v1/buyer/team/invitations/[invitationId]` | BTEAM-05 | Owner | WF-029 | M2 | done |
| POST | `/api/v1/buyer/team/invitations/[invitationId]/resend` | BTEAM-06 | Owner | WF-029 | M2 | done |
| PATCH, DELETE | `/api/v1/buyer/team/members/[membershipId]` | BTEAM-03, BTEAM-04 | Owner; last Owner → 409 `last_owner` | WF-029 | M2 | done |
| POST | `/api/v1/buyer/inquiries` | INQ-01 | buyer Owner, Manager; supplier must be listable, product public | WF-001, 005, 006, 007, 008, 009 | M2 | done |
| GET | `/api/v1/help/articles` | HELP-01 | public | WF-030 | M2 | done |
| GET | `/api/v1/help/articles/[slug]` | HELP-02 | public | WF-030 | M2 | done |
| POST | `/api/v1/contact-requests` | CONT-01 | public; flag `FF_CONTACT_FORM_TICKETS` (off: 404) | WF-130 | M2 (proposed) | done |
| GET | `/api/cron/saved-search-alerts` | CRON-09 | none (cron secret); flag `FF_SAVED_SEARCHES` | WF-013 | M2 (proposed) | done |
| GET | `/api/cron/documents-expiry` | CRON-01 | none (cron secret) | WF-034, WF-085 | in | done |
| GET | `/api/cron/quotations-expire` | CRON-02 | none (cron secret) | WF-048, WF-018 | M3 | done |
| GET | `/api/cron/rfqs-expire` | CRON-03 | none (cron secret) | WF-016, WF-046 | M3 | done |
| GET | `/api/test-support/outbox/latest` | TSUP-01 | none (test-support secret header) | — | test-only | done |
| GET | `/api/test-support/otp/latest` | TSUP-02 | none (test-support secret header) | — | test-only | done |
| POST | `/api/test-support/fixtures` | TSUP-03 | none (test-support secret header) | — | test-only | done |
| POST | `/api/test-support/fixtures/reset` | TSUP-04 | none (test-support secret header) | — | test-only | done |
| POST | `/api/test-support/staff-totp` | TSUP-05 | none (test-support secret header) | — | test-only | done |

### M5 API route handlers (113 operations)
This table was generated from the M5 rows of `docs/API_INVENTORY.md` (T5-29, 4 Dec 2026). Each path was checked against a `route.ts` under `apps/web/src/app` that exports the method. 112 operations are served. SLA-03 has no route by design (B-101: the BR-TKT-02 targets are fixed), so it answers the catch-all 404. Proposed operations (Scope `proposed`) answer 404 while their flag is off, through `flagGate`. "Roles" is the API_INVENTORY role list; the key each route checks is `x-permission` in OpenAPI. Staff routes also need a 2FA-verified session and at most 30 minutes idle.

| Method | Route | API ID | Roles | WF-IDs | Scope | Status |
|---|---|---|---|---|---|---|
| GET | `/api/cron/clearance-eligibility` | CRON-06 | cron | WF-071, WF-053 | proposed | done |
| GET | `/api/cron/ticket-sla` | CRON-07 | cron | WF-078, WF-081 | in | done |
| GET | `/api/cron/disputes-auto-close` | CRON-08 | cron | WF-073 | in | done |
| GET | `/api/v1/buyer/orders/facets` | ORD-15 | buyer:owner,manager,viewer | WF-025 | in | done |
| GET | `/api/v1/admin/finance/dashboard` | PAY-01 | staff:super_admin,finance | WF-099, WF-071 | in | done |
| GET | `/api/v1/admin/finance/payments` | PAY-02 | staff:super_admin,finance | WF-071, WF-099 | in | done |
| POST | `/api/v1/admin/finance/payments/[paymentId]/record-received` | PAY-03 | staff:super_admin,finance | WF-071, WF-101 | in | done |
| GET | `/api/v1/admin/finance/clearance-queue` | PAY-04 | staff:super_admin,finance | WF-071, WF-099 | in | done |
| POST | `/api/v1/admin/finance/payments/[paymentId]/clear` | PAY-05 | staff:super_admin,finance | WF-071 | in | done |
| POST | `/api/v1/admin/finance/payments/[paymentId]/hold` | PAY-06 | staff:super_admin,finance | WF-071 | in | done |
| POST | `/api/v1/admin/finance/payments/[paymentId]/release` | PAY-07 | staff:super_admin,finance | WF-071 | in | done |
| POST | `/api/v1/admin/finance/payments/[paymentId]/record-refund` | PAY-08 | staff:super_admin,finance | WF-071, WF-108 | in | done |
| GET | `/api/v1/admin/finance/payments/[paymentId]` | PAY-09 | staff:super_admin,finance | WF-071, WF-101 | in | done |
| GET | `/api/v1/admin/finance/settlements` | STL-01 | staff:super_admin,finance | WF-102, WF-071 | in | done |
| POST | `/api/v1/admin/finance/settlements` | STL-02 | staff:super_admin,finance | WF-071, WF-102 | in | done |
| GET | `/api/v1/admin/finance/settlements/[settlementId]` | STL-03 | staff:super_admin,finance | WF-102, WF-071 | in | done |
| POST | `/api/v1/admin/finance/settlements/[settlementId]/approve` | STL-04 | staff:super_admin,finance | WF-102, WF-071 | in | done |
| POST | `/api/v1/admin/finance/settlements/[settlementId]/mark-paid` | STL-05 | staff:super_admin,finance | WF-102, WF-071 | in | done |
| POST | `/api/v1/admin/finance/settlements/[settlementId]/mark-failed` | STL-06 | staff:super_admin,finance | WF-102, WF-071 | in | done |
| POST | `/api/v1/admin/finance/settlements/[settlementId]/retry` | STL-07 | staff:super_admin,finance | WF-102, WF-071 | in | done |
| POST | `/api/v1/admin/finance/settlements/[settlementId]/reconcile` | STL-08 | staff:super_admin,finance | WF-102 | proposed | done |
| GET | `/api/v1/admin/finance/exceptions` | STL-09 | staff:super_admin,finance | WF-071, WF-099 | in | done |
| GET | `/api/v1/admin/finance/reports/export` | STL-10 | staff:super_admin,finance | WF-071, WF-099, WF-100 | in | done |
| GET | `/api/v1/admin/finance/invoices` | INV-01 | staff:super_admin,finance | WF-100 | in | done |
| GET | `/api/v1/admin/finance/invoices/[invoiceId]` | INV-02 | staff:super_admin,finance | WF-101 | in | done |
| GET | `/api/v1/admin/finance/invoices/[invoiceId]/pdf` | INV-03 | staff:super_admin,finance | WF-101 | in | done |
| POST | `/api/v1/admin/finance/invoices` | INV-04 | staff:super_admin,finance | WF-100, WF-101 | in | done |
| GET | `/api/v1/buyer/invoices` | INV-05 | buyer:owner,manager,viewer | WF-028 | in | done |
| GET | `/api/v1/buyer/invoices/[invoiceId]/pdf` | INV-06 | buyer:owner,manager,viewer | WF-028 | in | done |
| GET | `/api/v1/supplier/invoices` | INV-07 | supplier:owner,manager,finance | WF-053 | in | done |
| GET | `/api/v1/supplier/invoices/[invoiceId]/pdf` | INV-08 | supplier:owner,manager,finance | WF-053 | in | done |
| GET | `/api/v1/buyer/payment-receipts` | INV-09 | buyer:owner,manager,viewer | WF-028 | proposed | done |
| POST | `/api/v1/buyer/payment-receipts` | INV-10 | buyer:owner | WF-028 | proposed | done |
| GET | `/api/v1/supplier/finance/summary` | SFIN-01 | supplier:owner,manager,finance | WF-053 | in | done |
| GET | `/api/v1/supplier/finance/payments` | SFIN-02 | supplier:owner,manager,finance | WF-053, WF-054 | in | done |
| GET | `/api/v1/supplier/finance/settlements` | SFIN-03 | supplier:owner,manager,finance | WF-053, WF-054 | tracking-only | done |
| GET | `/api/v1/supplier/finance/settlements/[settlementId]` | SFIN-04 | supplier:owner,manager,finance | WF-053 | in | done |
| GET | `/api/v1/supplier/finance/export` | SFIN-05 | supplier:owner,finance | WF-053 | proposed | done |
| GET | `/api/v1/admin/settings/fx-rates` | FX-02 | staff:super_admin,finance | WF-103 | in | done |
| PUT | `/api/v1/admin/settings/fx-rates/[pair]` | FX-03 | staff:super_admin,finance | WF-103 | in | done |
| POST | `/api/v1/buyer/orders/[orderId]/disputes` | DSP-01 | buyer:owner,manager | WF-105, WF-026 | in | done |
| POST | `/api/v1/supplier/orders/[orderId]/disputes` | DSP-02 | supplier:owner,manager | WF-105, WF-050 | in | done |
| GET | `/api/v1/buyer/disputes/[disputeId]` | DSP-03 | buyer:owner,manager | WF-026, WF-105, WF-109 | in | done |
| GET | `/api/v1/supplier/disputes/[disputeId]` | DSP-04 | supplier:owner,manager,sales,logistics,finance | WF-050, WF-105, WF-109 | in | done |
| POST | `/api/v1/buyer/disputes/[disputeId]/messages` | DSP-05 | buyer:owner,manager | WF-026, WF-105 | in | done |
| POST | `/api/v1/supplier/disputes/[disputeId]/messages` | DSP-06 | supplier:owner,manager,sales,logistics | WF-050, WF-105 | in | done |
| POST | `/api/v1/buyer/disputes/[disputeId]/evidence` | DSP-07 | buyer:owner,manager | WF-105 | in | done |
| POST | `/api/v1/supplier/disputes/[disputeId]/evidence` | DSP-08 | supplier:owner,manager,sales,logistics | WF-105 | in | done |
| POST | `/api/v1/buyer/disputes/[disputeId]/appeal` | DSP-09 | buyer:owner,manager | WF-109, WF-105 | proposed | done |
| POST | `/api/v1/supplier/disputes/[disputeId]/appeal` | DSP-10 | supplier:owner,manager,sales,logistics | WF-109, WF-105 | proposed | done |
| GET | `/api/v1/admin/disputes` | ADSP-01 | staff:super_admin,disputes,operations,finance,support | WF-072, WF-106 | in | done |
| GET | `/api/v1/admin/disputes/[disputeId]` | ADSP-02 | staff:super_admin,disputes,operations,finance,support | WF-073, WF-107, WF-108, WF-109 | in | done |
| POST | `/api/v1/admin/disputes/[disputeId]/assign` | ADSP-03 | staff:super_admin,disputes | WF-073, WF-107 | in | done |
| POST | `/api/v1/admin/disputes/[disputeId]/start-investigation` | ADSP-04 | staff:super_admin,disputes | WF-073, WF-107 | in | done |
| POST | `/api/v1/admin/disputes/[disputeId]/request-info` | ADSP-05 | staff:super_admin,disputes | WF-073, WF-108 | in | done |
| POST | `/api/v1/admin/disputes/[disputeId]/resume` | ADSP-06 | staff:super_admin,disputes | WF-073, WF-108 | in | done |
| POST | `/api/v1/admin/disputes/[disputeId]/escalate` | ADSP-07 | staff:super_admin,disputes | WF-073 | in | done |
| POST | `/api/v1/admin/disputes/[disputeId]/resolve` | ADSP-08 | staff:super_admin,disputes | WF-108, WF-109 | in | done |
| POST | `/api/v1/admin/disputes/[disputeId]/close` | ADSP-09 | staff:super_admin,disputes | WF-073, WF-107 | in | done |
| GET | `/api/v1/admin/disputes/[disputeId]/messages` | ADSP-10 | staff:super_admin,disputes,operations,finance,support | WF-108 | in | done |
| POST | `/api/v1/admin/disputes/[disputeId]/messages` | ADSP-11 | staff:super_admin,disputes | WF-108 | in | done |
| POST | `/api/v1/admin/disputes/[disputeId]/evidence` | ADSP-12 | staff:super_admin,disputes | WF-108 | in | done |
| POST | `/api/v1/admin/disputes/[disputeId]/proposals` | ADSP-13 | staff:super_admin,disputes | WF-108 | proposed | done |
| GET | `/api/v1/admin/settings/notification-templates` | NTPL-01 | staff:super_admin | WF-109 | in | done |
| PATCH | `/api/v1/admin/settings/notification-templates/[templateId]` | NTPL-02 | staff:super_admin | WF-109 | in | done |
| GET | `/api/v1/support/dashboard` | TKT-01 | staff:super_admin,support | WF-077 | in | done |
| GET | `/api/v1/support/tickets` | TKT-02 | staff:super_admin,verification,moderator,operations,finance,disputes,support | WF-078, WF-080 | in | done |
| POST | `/api/v1/support/tickets` | TKT-03 | staff:super_admin,support | WF-078, WF-079 | in | done |
| GET | `/api/v1/support/tickets/[ticketId]` | TKT-04 | staff:super_admin,verification,moderator,operations,finance,disputes,support | WF-079 | in | done |
| PATCH | `/api/v1/support/tickets/[ticketId]` | TKT-05 | staff:super_admin,verification,moderator,operations,finance,disputes,support | WF-079 | in | done |
| POST | `/api/v1/support/tickets/[ticketId]/assign` | TKT-06 | staff:super_admin,support | WF-079, WF-080 | in | done |
| POST | `/api/v1/support/tickets/[ticketId]/status` | TKT-07 | staff:super_admin,verification,moderator,operations,finance,disputes,support | WF-079 | in | done |
| GET | `/api/v1/support/tickets/[ticketId]/messages` | TKT-08 | staff:super_admin,verification,moderator,operations,finance,disputes,support | WF-079 | in | done |
| POST | `/api/v1/support/tickets/[ticketId]/messages` | TKT-09 | staff:super_admin,verification,moderator,operations,finance,disputes,support | WF-079 | in | done |
| POST | `/api/v1/support/tickets/[ticketId]/escalate` | TKT-10 | staff:super_admin,verification,moderator,operations,finance,disputes,support | WF-079 | in | done |
| POST | `/api/v1/support/tickets/[ticketId]/merge` | TKT-11 | staff:super_admin,support | WF-079, WF-080 | in | done |
| POST | `/api/v1/support/tickets/[ticketId]/reopen` | TKT-12 | staff:super_admin,support | WF-079 | in | done |
| POST | `/api/v1/support/tickets/bulk` | TKT-13 | staff:super_admin,support | WF-078, WF-080 | in | done |
| GET | `/api/v1/support/lookup` | TKT-14 | staff:super_admin,support | WF-079, WF-078 | in | done |
| GET | `/api/v1/support/escalations` | TKT-15 | staff:super_admin,verification,moderator,operations,finance,disputes,support | WF-077, WF-078, WF-079 | in | done |
| POST | `/api/v1/support/escalations/[escalationId]/close` | TKT-16 | staff:super_admin,operations,finance,verification,disputes | WF-079, WF-077 | in | done |
| GET | `/api/v1/support/sla/dashboard` | SLA-01 | staff:super_admin,support | WF-081 | proposed | done |
| GET | `/api/v1/support/sla/policies` | SLA-02 | staff:super_admin,support | WF-081, WF-079 | in | done |
| PUT | `/api/v1/support/sla/policies/[priority]` | SLA-03 | staff:super_admin | WF-081 | proposed | not served (404) |
| GET | `/api/v1/support/sla/escalation-rules` | SLA-04 | staff:super_admin | WF-081 | proposed | done |
| POST | `/api/v1/support/sla/escalation-rules` | SLA-05 | staff:super_admin | WF-081 | proposed | done |
| PATCH | `/api/v1/support/sla/escalation-rules/[ruleId]` | SLA-06 | staff:super_admin | WF-081 | proposed | done |
| DELETE | `/api/v1/support/sla/escalation-rules/[ruleId]` | SLA-07 | staff:super_admin | WF-081 | proposed | done |
| GET | `/api/v1/support/settings/team` | SSET-01 | staff:super_admin,support | WF-084 | proposed | done |
| PATCH | `/api/v1/support/settings/team/[userId]` | SSET-02 | staff:super_admin | WF-084 | proposed | done |
| GET | `/api/v1/support/settings` | SSET-03 | staff:super_admin,support | WF-084 | proposed | done |
| PUT | `/api/v1/support/settings` | SSET-04 | staff:super_admin | WF-084 | proposed | done |
| GET | `/api/v1/support/kb/articles` | KB-01 | staff:super_admin,verification,moderator,operations,finance,disputes,support | WF-082 | in | done |
| GET | `/api/v1/support/kb/articles/[articleId]` | KB-02 | staff:super_admin,verification,moderator,operations,finance,disputes,support | WF-082, WF-083 | in | done |
| POST | `/api/v1/support/kb/articles` | KB-03 | staff:super_admin,support | WF-083 | proposed | done |
| PATCH | `/api/v1/support/kb/articles/[articleId]` | KB-04 | staff:super_admin,support | WF-083 | proposed | done |
| POST | `/api/v1/support/kb/articles/[articleId]/publish` | KB-05 | staff:super_admin,support | WF-083 | proposed | done |
| POST | `/api/v1/support/kb/articles/[articleId]/archive` | KB-06 | staff:super_admin,support | WF-083 | proposed | done |
| GET | `/api/v1/support/kb/suggestions` | KB-07 | staff:super_admin,verification,moderator,operations,finance,disputes,support | WF-079 | in | done |
| GET | `/api/v1/support/canned-responses` | KB-08 | staff:super_admin,verification,moderator,operations,finance,disputes,support | WF-079, WF-083 | in | done |
| POST | `/api/v1/support/canned-responses` | KB-09 | staff:super_admin,support | WF-083 | proposed | done |
| PATCH | `/api/v1/support/canned-responses/[responseId]` | KB-10 | staff:super_admin,support | WF-083 | proposed | done |
| DELETE | `/api/v1/support/canned-responses/[responseId]` | KB-11 | staff:super_admin,support | WF-083 | proposed | done |
| GET | `/api/v1/admin/dashboard` | ADASH-01 | staff:super_admin,verification,moderator,operations,finance,disputes | WF-058 | in | done |
| GET | `/api/v1/admin/audit-logs` | AUD-01 | staff:super_admin,verification,moderator,operations,finance,disputes | WF-074, WF-088 | in | done |
| GET | `/api/v1/admin/audit-logs/[auditLogId]` | AUD-02 | staff:super_admin,verification,moderator,operations,finance,disputes | WF-074 | in | done |
| GET | `/api/v1/admin/audit-logs/export` | AUD-03 | staff:super_admin | WF-074 | in | done |
| GET | `/api/v1/admin/settings/[section]` | SET-01 | staff:super_admin,operations,finance | WF-075 | in | done |
| PUT | `/api/v1/admin/settings/[section]` | SET-02 | staff:super_admin,operations,finance | WF-075 | in | done |
| GET | `/api/v1/admin/settings/roles` | ROLE-01 | staff:super_admin | WF-075 | in | done |
| POST | `/api/v1/admin/settings/roles` | ROLE-02 | staff:super_admin | WF-075 | in | done |
| PATCH | `/api/v1/admin/settings/roles/[roleId]` | ROLE-03 | staff:super_admin | WF-075 | in | done |
| DELETE | `/api/v1/admin/settings/roles/[roleId]` | ROLE-04 | staff:super_admin | WF-075 | in | done |

## Scheduled jobs
- `/api/cron/documents-expiry` (CRON-01) answers only `Authorization: Bearer $CRON_SECRET`. `apps/web/vercel.json` declares no Vercel Cron schedule, because Vercel Cron invokes only production deployments and staging is the `develop` Preview URL. On staging, `.github/workflows/staging-cron.yml` calls the route daily at 03:17 UTC (and on manual dispatch). It skips until `STAGING_CRON_SECRET` exists (B-54).
- `/api/cron/saved-search-alerts` (CRON-09, M2) uses the same `CRON_SECRET` check, is 404 while `FF_SAVED_SEARCHES` is off, and handles a bounded number of searches per run (c8b1a7a). `.github/workflows/staging-cron.yml` calls it daily next to documents-expiry; it skips until B-54 sets `STAGING_CRON_SECRET`.
- `/api/cron/ticket-sla` (CRON-07, M5) and `/api/cron/disputes-auto-close` (CRON-08, M5) use the same Bearer `CRON_SECRET` check. CRON-07 stamps at-risk / breached / first-response events once each, applies escalation rules with FF_SLA_ESCALATION_RULES on, and closes Resolved tickets 5 days after resolution. CRON-08 closes Resolved disputes 7 days after resolution. Both are in `.github/workflows/staging-cron.yml` and stay in `PENDING_ROUTES` until M5 reaches `develop` (T5-31, `5aed6e5`). They run by hand on staging while B-83 is open. `/api/cron/clearance-eligibility` (CRON-06) is 404 while FF_AUTO_CLEAR is off and is not scheduled: eligibility is a query predicate (CTO D2).

## Not yet implemented (planned)
- `/api/docs` rendered OpenAPI: planned (see `docs/API_REFERENCE.md`).
- WF-104 has no route (D-08). The deferred M4 screens have no route either: WF-092 (D-05), WF-093, WF-094 (D-02), WF-096 and WF-097 (D-06).

Cron jobs built in earlier milestones: `/api/cron/quotations-expire` (CRON-02) and `/api/cron/rfqs-expire` (CRON-03, M3) run through the ADR-008 trade-state module in `SKIP LOCKED` batches. `/api/cron/orders-auto-cancel` (CRON-04) and `/api/cron/orders-auto-confirm` (CRON-05, M4) are no longer pending on staging (`6dd2e91`). All of them use the Bearer `CRON_SECRET` check and are called by `.github/workflows/staging-cron.yml`.
