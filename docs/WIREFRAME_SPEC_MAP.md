# Wireframe → spec → route map (kickoff proposal)

Generated at kickoff, 29 Nov 2026, from `design/wireframes/` (132 files, checksums verified) and `docs/spec/00–13`. Routes come from spec 03 where one exists; **"proposed"** routes are kickoff proposals for screens that spec 03 does not route, and need founder approval. Flags: **GAP** = no or partial spec; **CONFLICT** = contradicts spec 01 scope or another source.

**Later rulings (this map stays the kickoff snapshot; `docs/WIREFRAME_INVENTORY.md` and `docs/TRACEABILITY.md` hold the current routes).** M4 rows, synced 2 Dec 2026 (T4-01): WF-020–023 are tracking-only under D-01 and use one spec-only step shell `/buyer/orders/new` (`?from=cart`, `?step=review`, `?step=confirm`; Draft orders per supplier are the cart, M4 CTO D6) plus `/buyer/orders/:id/confirmation`, not `/buyer/cart` or `/buyer/checkout/*`; WF-027 also gets the spec-only list `/buyer/shipments` (M4 CTO D9); WF-052 is manual tracking (D-02); WF-092 (D-05), WF-093 and WF-094 (D-02), WF-096 and WF-097 (D-06) are deferred; WF-095 is a buyer screen (C-12) at `/buyer/orders/:id`; WF-091 uses `/admin/orders/lifecycle` with spec 08 §B captions. M5 rows, synced 3 Dec 2026 (T5-01, `docs/reviews/M5/scope.md` §1, §9): WF-028 keeps `/buyer/invoices` (no 03 route; buyer sidebar "Invoices"); WF-054 is tracking-only at `/supplier/finance/payouts` (D-03: history, no payout request); WF-055 adds `/supplier/settings/{profile,security}` (F-SUP-09); WF-071 is the operations tab `/admin/finance?tab=operations` beside the WF-099 dashboard; WF-072 = WF-106 and WF-073 = WF-107 are one implementation at `/admin/disputes` (`?view=board`) and `/admin/disputes/:id` (D-13), WF-108 / WF-109 are its `?tab=mediation` / `?tab=resolution`; WF-075 sits with the spec-only sections `/admin/settings/{roles,notifications,marketplace,orders,security}`; WF-081, WF-083, WF-084 are D-10 screens (flags on in staging) at `/support/sla`, `/support/kb/:article` + `/support/kb/new`, `/support/settings`; WF-103 is FX display rates only at `/admin/settings/currency` (D-07, gateway rejected BR-PAY-11); WF-104 is deferred (D-08) and has no route (the kickoff `/admin/finance/exceptions` is the spec-only exceptions queue, 03 §E); WF-105 is the buyer and supplier `/…/orders/:id/dispute` (intake, then case view, M5 CTO D7).

| WF-ID | Screen | App | Milestone | Spec | Route | Notes |
|---|---|---|---|---|---|---|
| WF-001 | Homepage | marketplace | M2 | 04§1 | / |  |
| WF-002 | Category Landing | marketplace | M2 | 04§2 | /c/:category/:sub? |  |
| WF-003 | Product Discovery Grid View | marketplace | M2 | 04§2 | /search?view=grid |  |
| WF-004 | Product Discovery List View | marketplace | M2 | 04§2 | /search?view=list |  |
| WF-005 | Product Card Preview | marketplace | M2 | 04§2, 02§8 | (component: ProductCard) | Component state sheet, not a route |
| WF-006 | Product Detail | marketplace | M2 | 04§3 | /p/:slug-:id |  |
| WF-007 | Product Detail Mobile Sticky Action Variant | marketplace | M2 | 04§3, 10§2 | /p/:slug-:id (<768px) | Mobile variant; shows Add to Cart / Buy Now — CONFLICT with 01 out-of-scope payments |
| WF-008 | Supplier Discovery List Grid | marketplace | M2 | 04§4 | /suppliers |  |
| WF-009 | Supplier Profile | marketplace | M2 | 04§5 | /s/:slug-:id |  |
| WF-010 | Featured Collections Promotional Landing | marketplace | M2 | — (none) | proposed /collections/:slug | GAP: no spec section or route |
| WF-011 | Trending Featured Suppliers Hub | marketplace | M2 | 04§4 (partial) | proposed /suppliers/featured | GAP: no route in 03 |
| WF-012 | Saved Products Wishlist | buyer | M2 | 03§C | /buyer/saved?tab=products |  |
| WF-013 | Saved Searches Saved Filters | buyer | M2 | 03§C (partial) | proposed /buyer/saved?tab=searches | GAP: 03 lists saved products & suppliers only |
| WF-014 | RFQ Create Step 1 Product Qty | buyer | M3 | 04§9 | /buyer/rfqs/new (step 1); /rfq/new prompts login |  |
| WF-015 | RFQ Create Step 2 Terms Incoterm Attachments | buyer | M3 | 04§9 | /buyer/rfqs/new (step 2) |  |
| WF-016 | RFQ Marketplace | buyer | M3 | 04§9, 03§C | /buyer/rfqs | Named "RFQ Marketplace" but is the buyer RFQ list |
| WF-017 | RFQ Detail Thread | buyer | M3 | 04§9 | /buyer/rfqs/:id |  |
| WF-018 | Quotation Comparison | buyer | M3 | 04§10 | /buyer/rfqs/:id/compare |  |
| WF-019 | Inquiry Message Thread | buyer | M3 | 04§8 | /buyer/inquiries/:id |  |
| WF-020 | Cart Direct Supplier Checkout Entry | buyer | M4 | — (01 out of scope) | proposed /buyer/cart | CONFLICT: cart/checkout; 01 excludes in-platform payments — ruling needed |
| WF-021 | Checkout Review Shipping Options | buyer | M4 | — (01 out of scope) | proposed /buyer/checkout/review | CONFLICT: ruling needed |
| WF-022 | Checkout Payment Confirm | buyer | M4 | — (01 out of scope) | proposed /buyer/checkout/confirm | CONFLICT: payment step — ruling needed |
| WF-023 | Order Confirmation | buyer | M4 | 04§11 (order created) | proposed /buyer/orders/:id/confirmation | CONFLICT: reached via checkout — ruling needed |
| WF-024 | Buyer Dashboard | buyer | M4 | 04§7 | /buyer |  |
| WF-025 | Buyer Orders List | buyer | M4 | 04§11 | /buyer/orders |  |
| WF-026 | Buyer Order Detail | buyer | M4 | 04§11 | /buyer/orders/:id |  |
| WF-027 | Shipment Tracking | buyer | M4 | 04§12 | /buyer/shipments/:id |  |
| WF-028 | Invoices Payment Receipts | buyer | M5 | 08 (clearance), 09 | proposed /buyer/invoices | GAP: no buyer invoices route in 03 |
| WF-029 | Buyer Profile Account Settings | buyer | M2 | 04§13 | /buyer/settings/{profile,company,addresses,security,notifications,region} |  |
| WF-030 | Help Knowledge Base Contact | buyer | M2 | 03§A | /help, /help/:article; /buyer/support | Contact part overlaps WF-130 |
| WF-031 | Supplier Registration Step 1 Company Basic Info | supplier | M1 | 05§1 | /onboarding/supplier (step 1) |  |
| WF-032 | Supplier Registration Step 2 Legal Bank Details | supplier | M1 | 05§1 | /onboarding/supplier (step 2) | Bank details: storage/encryption rule needed |
| WF-033 | Supplier Registration Step 3 Factory Team Info | supplier | M1 | 05§1 | /onboarding/supplier (step 3) |  |
| WF-034 | Verification Center | supplier | M1 | 05§4 | /supplier/verification |  |
| WF-035 | Supplier Portal Dashboard | supplier | M1 | 05§2 | /supplier |  |
| WF-036 | Company Profile Edit | supplier | M1 | 05§3 | /supplier/company |  |
| WF-037 | Supplier Team Access Management | supplier | M1 | 05§13, 03§D | /supplier/settings/team |  |
| WF-038 | Product Management List | supplier | M1 | 05§5 | /supplier/products |  |
| WF-039 | Product Detail Supplier View | supplier | M1 | 05§5 | /supplier/products/:id |  |
| WF-040 | Add Product Multi step Form | supplier | M1 | 05§6 | /supplier/products/new |  |
| WF-041 | Edit Product Multi step Form | supplier | M1 | 05§6 | /supplier/products/:id/edit |  |
| WF-042 | Bulk Product Upload CSV Import | supplier | M1 | — (none) | proposed /supplier/products/import | GAP: bulk CSV import not in spec |
| WF-043 | Product Moderation Appeal Flow | supplier | M1 | 05§5, 06§6 | /supplier/products/:id (appeal) | GAP: appeal flow not defined in 06 |
| WF-044 | Inquiries List | supplier | M3 | 05§7 | /supplier/inquiries |  |
| WF-045 | Inquiry Message Detail | supplier | M3 | 05§7 | /supplier/inquiries/:id |  |
| WF-046 | RFQ Opportunities Supplier Facing List | supplier | M3 | 05§8 | /supplier/rfqs |  |
| WF-047 | Quotation Composer Templates | supplier | M3 | 05§9 | /supplier/quotations/new | Templates not in spec (GAP, minor) |
| WF-048 | Quotations List History | supplier | M3 | 05§9 | /supplier/quotations |  |
| WF-049 | Supplier Orders List | supplier | M4 | 05§10 | /supplier/orders |  |
| WF-050 | Supplier Order Detail | supplier | M4 | 05§10 | /supplier/orders/:id |  |
| WF-051 | Shipping Dashboard | supplier | M4 | 05§11 | /supplier/shipments |  |
| WF-052 | Shipping Detail Carrier Integration View | supplier | M4 | 05§11 (manual tracking) | /supplier/shipments/:id | CONFLICT: carrier integration; 01 says manual tracking + carrier links |
| WF-053 | Finance Settlements Ledger | supplier | M5 | 05§12 | /supplier/finance, /supplier/finance/settlements/:id |  |
| WF-054 | Payout Request Payment History | supplier | M5 | 05§12 (partial) | proposed /supplier/finance/payouts | CONFLICT: payout request — ruling needed |
| WF-055 | Supplier Notifications Settings | supplier | M5 | 05§13 | /supplier/notifications, /supplier/settings/notifications |  |
| WF-056 | Admin Login | admin | M0 | 06§1 | /admin/sign-in |  |
| WF-057 | Admin Login 2FA Screen | admin | M0 | 06§1 | /admin/sign-in (2FA step) |  |
| WF-058 | Admin Dashboard | admin | M5 | 06§2 | /admin |  |
| WF-059 | User Management List | admin | M1 | 06§3 | /admin/users |  |
| WF-060 | User Management Detail Impersonation | admin | M1 | 06§3 | /admin/users/:id | Impersonation must be read-only + audited (CLAUDE.md) |
| WF-061 | Supplier Management List Filters | admin | M1 | 06§4 | /admin/suppliers |  |
| WF-062 | Supplier Verification Queue Detail | admin | M1 | 06§5 | /admin/verification/:caseId |  |
| WF-063 | Product Moderation Queue List | admin | M1 | 06§6 | /admin/moderation |  |
| WF-064 | Product Moderation Detail Action Panel | admin | M1 | 06§6 | /admin/moderation/:productId |  |
| WF-065 | Category Taxonomy Editor | admin | M1 | 06§7 | /admin/categories |  |
| WF-066 | HS Code Mapping Screen | admin | M1 | 06§7 (partial) | proposed /admin/categories/hs-codes | GAP: HS-code mapping not detailed |
| WF-067 | RFQ Quotation Monitoring List Detail | admin | M3 | 06§8 | /admin/rfqs, /admin/quotations, /admin/inquiries |  |
| WF-068 | Order Operations Monitor List Exceptions | admin | M4 | 06§9 | /admin/orders |  |
| WF-069 | Order Detail | admin | M4 | 06§9 | /admin/orders/:id |  |
| WF-070 | Shipment Monitoring Exceptions Dashboard | admin | M4 | 06§10 | /admin/shipments |  |
| WF-071 | Finance Settlement Operations | admin | M5 | 06§11 | /admin/finance |  |
| WF-072 | Dispute Management List | admin | M5 | 06§12 | /admin/disputes | Duplicates WF-106 (two dispute lists) |
| WF-073 | Dispute Detail Case Actions | admin | M5 | 06§12 | /admin/disputes/:id | Overlaps WF-107 |
| WF-074 | Audit Logs Activity History | admin | M5 | 06§13 | /admin/audit |  |
| WF-075 | System Settings Localization | admin | M5 | 06§14 | /admin/settings/system | CONFLICT: localization; 01 says English only |
| WF-076 | Support Console Login SSO | support | M0 | 07, 03§B | proposed /support/sign-in | GAP: SSO provider not specified; 03 has no support sign-in route |
| WF-077 | Agent Dashboard | support | M5 | 07 dashboard | /support |  |
| WF-078 | Tickets List | support | M5 | 07 ticket list | /support/tickets |  |
| WF-079 | Ticket Detail | support | M5 | 07 ticket detail | /support/tickets/:id |  |
| WF-080 | Ticket Assignment Queue Management | support | M5 | 07 (assignment) | /support/tickets?view=queue | Queue mgmt partially specified |
| WF-081 | SLA Dashboard Escalation Rules | support | M5 | 07 priority & SLA | proposed /support/sla | GAP: escalation rules editor not specified |
| WF-082 | Knowledge Base List Search | support | M5 | 03§F | /support/kb |  |
| WF-083 | KB Article Editor Suggested Replies | support | M5 | 03§F (partial) | /support/kb/:article (edit) | GAP: editor + "suggested replies" not specified |
| WF-084 | Support Settings Team Management | support | M5 | — (none) | proposed /support/settings | GAP: support settings/team not specified |
| WF-085 | Verification Dashboard | admin/verification | M1 | 06§5 | /admin/verification |  |
| WF-086 | Company Verification Review | admin/verification | M1 | 06§5 | /admin/verification/:caseId | Overlaps WF-062 |
| WF-087 | Verification Resubmission Form | admin/verification | M1 | 05§4 | /supplier/verification (resubmit) | App says admin; screen is supplier-facing — confirm |
| WF-088 | Verification Audit Trail History | admin/verification | M1 | 06§5, 06§13 | /admin/verification/:caseId?tab=history |  |
| WF-089 | Compliance Policy Criteria Page | admin/verification | M1 | — (none) | proposed /legal/verification-criteria | GAP: criteria content not supplied |
| WF-090 | Automated Flagging Rules Editor | admin/verification | M1 | — (01 excludes AI fraud scoring) | proposed /admin/settings/verification | CONFLICT: automated flagging — ruling needed |
| WF-091 | Order Lifecycle Map | admin/order-ops | M4 | 08 | proposed /admin/orders/lifecycle | Reference/visual map of spec 08 |
| WF-092 | Warehouse Pick Pack Ops Dashboard | admin/order-ops | M4 | — (none) | proposed /admin/warehouse | CONFLICT: Tenzen holds no inventory per spec — ruling needed |
| WF-093 | Carrier Integration Shipping Partners Page | admin/order-ops | M4 | — (01 no live carrier APIs) | proposed /admin/settings/carriers | CONFLICT: ruling needed |
| WF-094 | AWB Creation Label Printing Screen | admin/order-ops | M4 | — (01 no live carrier APIs) | proposed /admin/shipments/:id/awb | CONFLICT: ruling needed |
| WF-095 | Delivery Confirmation Screen | admin/order-ops | M4 | 04§11, 08 | /buyer/orders/:id (confirm delivery) | App says admin; delivery confirmation is a buyer action in 08 — confirm |
| WF-096 | Return Refund Request | admin/order-ops | M4 | — (none) | proposed /buyer/orders/:id/return | CONFLICT: returns not in spec — ruling needed |
| WF-097 | Return Refund Management | admin/order-ops | M4 | — (none) | proposed /admin/returns | CONFLICT: ruling needed |
| WF-098 | Shipment Exception Incident Detail | admin/order-ops | M4 | 06§10 | /admin/shipments/:id |  |
| WF-099 | Finance Dashboard | admin/finance | M5 | 06§11 | /admin/finance |  |
| WF-100 | Invoices List Filters | admin/finance | M5 | 06§11 | /admin/finance/invoices |  |
| WF-101 | Invoice Detail PDF Viewer | admin/finance | M5 | 06§11 | /admin/finance/invoices/:id |  |
| WF-102 | Settlement Reconciliation Screen | admin/finance | M5 | 06§11 | /admin/finance/settlements |  |
| WF-103 | Payment Gateway Currency Rates Management | admin/finance | M5 | — (01 no payment rails) | proposed /admin/settings/currency | CONFLICT: payment gateway — ruling needed (FX display rates may be OK) |
| WF-104 | Chargebacks Refunds Dispute Ledger | admin/finance | M5 | — (01 no payment rails) | proposed /admin/finance/exceptions | CONFLICT: chargebacks — ruling needed |
| WF-105 | Dispute Intake Form | admin/disputes | M5 | 06§12, 08 | /buyer/orders/:id/dispute (+ supplier) | Intake is buyer/supplier-facing; inventory app says admin |
| WF-106 | Dispute Case List | admin/disputes | M5 | 06§12 | /admin/disputes | Duplicate of WF-072 |
| WF-107 | Dispute Case Detail | admin/disputes | M5 | 06§12 | /admin/disputes/:id | Duplicate of WF-073 |
| WF-108 | Mediation Resolution Workspace | admin/disputes | M5 | 06§12 | /admin/disputes/:id?tab=mediation |  |
| WF-109 | Resolution Outcome Notifications | admin/disputes | M5 | 06§12, 08 | (notification templates + /admin/disputes/:id) |  |
| WF-110 | Global Header Desktop Variant | shared | M0 | 03 global shell | (shell: marketplace header) |  |
| WF-111 | Global Header Mobile Bottom Nav Variant | shared | M0 | 03 mobile, 10§2 | (shell: mobile bottom nav, buyer only) |  |
| WF-112 | Mega Menu Category Nav Panel | shared | M0 | 03 global shell | (shell: mega menu) |  |
| WF-113 | Global Search Overlay Results Modal | shared | M0 | 03 global shell | (overlay: global search) |  |
| WF-114 | Notifications Panel Activity Feed | shared | M0 | 02§8, 03§C | (panel) + /buyer/notifications |  |
| WF-115 | Account Menu Portal Switcher | shared | M0 | 03 global shell, 13 gaps | (menu: account + workspace switcher) | 13 says switcher must show only the user's roles |
| WF-116 | Footer Trust Partners Block | shared | M0 | 03 footer | (shell: footer) | Contact details conflict — see C-05 |
| WF-117 | Toast Queue Inline Alerts Demo | shared | M0 | 02§8, 10§1 | (component: toasts/alerts) |  |
| WF-118 | Universal Confirm Modal | shared | M0 | 02§8, 10§1 | (component: confirm modal) |  |
| WF-119 | Unsaved Changes Warning Modal | shared | M0 | 10§1, 10§5 | (component: unsaved-changes) |  |
| WF-120 | File Upload Library Asset Manager | shared | M0 | 02§8 | (component: file upload/asset manager) |  |
| WF-121 | Right side Drawer | shared | M0 | 02§8 | (component: drawer) |  |
| WF-122 | 404 Not Found Page | shared | M0 | 10§1 | (route: not-found) |  |
| WF-123 | 500 Server Error Page | shared | M0 | 10§1 | (route: error) |  |
| WF-124 | Maintenance Coming Soon Page | shared | M0 | 10§1 (banner) | (route: maintenance) |  |
| WF-125 | Design Tokens Style Guide | shared | M0 | 02 | /__styleguide (dev/staging only) | Internal reference |
| WF-126 | Component Showcase Buttons Inputs Selects Datepi | shared | M0 | 02§8 | /__styleguide/components | Internal reference |
| WF-127 | Table Examples Column Toggle Patterns | shared | M0 | 02§8, 10§2 | /__styleguide/tables | Internal reference |
| WF-128 | Skeletons Loading Library | shared | M0 | 10§1 | /__styleguide/skeletons | Internal reference |
| WF-129 | About Us Our Story | marketplace | M2 | 03§A (info pages) | proposed /about | GAP: About content not supplied |
| WF-130 | Contact Us Get in Touch | marketplace | M2 | 03§A | proposed /contact | GAP: official contact details unconfirmed |
| WF-131 | Sign In Buyers Suppliers | shared | M0 | 04§6, 03§B | /auth/sign-in |  |
| WF-132 | Buyer Sign up Create Buyer Account | shared | M0 | 04§6, 03§B | /auth/sign-up?type=buyer → /onboarding/buyer |  |

**Totals:** 132 screens · 80 map directly to a spec section and route · 17 are shared components/shell/overlays (no route) · 15 have spec GAPs · 16 CONFLICT with spec scope.
