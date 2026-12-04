# Wireframe inventory

Source: the approved wireframe artifact "Tenzen.shop V1 Wireframes" (file list verified 29 Nov 2026: 132 screens WF-001…WF-132, plus `Main.dc.html`, which is an index canvas). The files are bundled in `design/wireframes/` and checksummed in `design/MANIFEST.sha256`.

Owner: product-analyst. Scopes and rulings finalized 29 Nov 2026 per `docs/DECISIONS.md` (D-01…D-25). M2 rows also cite the CTO decisions D1…D9 of 30 Nov 2026 in `docs/reviews/M2/scope.md` ("CTO D<n>"). M3 rows cite `docs/reviews/M3/scope.md` ("M3 scope D<n>", decisions pending with the CTO). Release switches `FF_RELEASE_M3_QUOTING` and `FF_RELEASE_M4_ORDERS` (CTO D2, ADR-007 §8) are release toggles, not business-rule flags: off in every environment until the target milestone ships. `scripts/trace-check.mjs` parses this table, so keep the column names.

Status synced 4 Dec 2026 (T5-29): a row is `done` when its TRACEABILITY row is Done, with evidence and a passing `@WF` test (M0–M5). Deferred rows stay `todo`; they have no route.

| WF-ID | Name | App | Route | Milestone | Scope | Ruling | Status |
|---|---|---|---|---|---|---|---|
| WF-001 | Homepage | marketplace | / | M2 | in | CTO D1 Send inquiry (INQ-01); CTO D2 Post RFQ behind FF_RELEASE_M3_QUOTING; CTO D7 spec 04 §1 content and order | done |
| WF-002 | Category Landing | marketplace | /c/:category/:sub? | M2 | in | CTO D2 Post RFQ behind FF_RELEASE_M3_QUOTING | done |
| WF-003 | Product Discovery Grid View | marketplace | /search?view=grid | M2 | in | CTO D2 filtered-empty Post RFQ behind FF_RELEASE_M3_QUOTING | done |
| WF-004 | Product Discovery List View | marketplace | /search?view=list | M2 | in | D-01 Request order behind FF_RELEASE_M4_ORDERS (CTO D2); CTO D1 Send inquiry | done |
| WF-005 | Product Card Preview | marketplace | (component: ProductCard) | M2 | in | CTO D1 Contact supplier = Send inquiry; BR-DISC-06 rejected (no unverified card) | done |
| WF-006 | Product Detail | marketplace | /p/:slug-:id | M2 | in | D-01 Request order behind FF_RELEASE_M4_ORDERS, Request quote behind FF_RELEASE_M3_QUOTING (CTO D2); CTO D1 Send inquiry; BR-DISC-08 rejected | done |
| WF-007 | Product Detail Mobile Sticky Action Variant | marketplace | /p/:slug-:id (<768px) | M2 | in | CTO D3 bar [Save] [Send inquiry] [Request quote, FF_RELEASE_M3_QUOTING]; Request order added in M4 (FF_RELEASE_M4_ORDERS, D-01) | done |
| WF-008 | Supplier Discovery List Grid | marketplace | /suppliers | M2 | in | CTO D1 Send inquiry; BR-DISC-06 rejected (no unverified row) | done |
| WF-009 | Supplier Profile | marketplace | /s/:slug-:id | M2 | in | CTO D1 Send inquiry; Request Custom RFQ behind FF_RELEASE_M3_QUOTING (CTO D2) | done |
| WF-010 | Featured Collections Promotional Landing | marketplace | /collections/:slug | M2 | in | D-10 proposed, flagged | done |
| WF-011 | Trending Featured Suppliers Hub | marketplace | /suppliers/featured | M2 | in | D-10 proposed, flagged | done |
| WF-012 | Saved Products Wishlist | buyer | /buyer/saved?tab=products | M2 | in | CTO D2 Post RFQ behind FF_RELEASE_M3_QUOTING; saved lists/compare FF_SAVED_LISTS (B-38) | done |
| WF-013 | Saved Searches Saved Filters | buyer | /buyer/saved?tab=searches | M2 | in | D-10 proposed, flagged | done |
| WF-014 | RFQ Create Step 1 Product Qty | buyer | /buyer/rfqs/new (step 1); /rfq/new prompts login | M3 | in | CTO D1 (1 Dec 2026): spec 04 §9 steps 1–2 of the four-step stepper, wireframe layout; release switch FF_RELEASE_M3_QUOTING on in M3 | done |
| WF-015 | RFQ Create Step 2 Terms Incoterm Attachments | buyer | /buyer/rfqs/new (step 2) | M3 | in | CTO D1 (1 Dec 2026): spec 04 §9 steps 3–4 + preview, submit, confirmation; edit limit B-06 (FF_RFQ_LIMITS off) | done |
| WF-016 | RFQ Marketplace | buyer | /buyer/rfqs | M3 | in | Buyer's own RFQ list (04 §9); public RFQ board BR-RFQ-20 rejected | done |
| WF-017 | RFQ Detail Thread | buyer | /buyer/rfqs/:id | M3 | in | Messages panel B-71 (FF_RFQ_MESSAGES off); shortlist ≤ 3 B-06; order shown as text while FF_RELEASE_M4_ORDERS off (M3 scope D2) | done |
| WF-018 | Quotation Comparison | buyer | /buyer/rfqs/:id/compare | M3 | in | Accept → order in Pending Supplier Acceptance (D-01, BR-ORD-28 rejected); ratings B-23 off; Export B-38 off | done |
| WF-019 | Inquiry Message Thread | buyer | /buyer/inquiries/:id | M3 | in | "Buy Now" → Request order behind FF_RELEASE_M4_ORDERS (D-01); label "Inquiries" (04 §8) | done |
| WF-020 | Cart Direct Supplier Checkout Entry | buyer | /buyer/orders/new?from=cart | M4 | tracking-only | D-01 order request, no payment capture | done |
| WF-021 | Checkout Review Shipping Options | buyer | /buyer/orders/new?step=review | M4 | tracking-only | D-01 review terms + shipping, no payment | done |
| WF-022 | Checkout Payment Confirm | buyer | /buyer/orders/new?step=confirm | M4 | tracking-only | D-01 payment instructions/terms only | done |
| WF-023 | Order Confirmation | buyer | /buyer/orders/:id/confirmation | M4 | tracking-only | D-01 order created in Pending Supplier Acceptance | done |
| WF-024 | Buyer Dashboard | buyer | /buyer | M4 | in |  | done |
| WF-025 | Buyer Orders List | buyer | /buyer/orders | M4 | in |  | done |
| WF-026 | Buyer Order Detail | buyer | /buyer/orders/:id | M4 | in |  | done |
| WF-027 | Shipment Tracking | buyer | /buyer/shipments/:id | M4 | in |  | done |
| WF-028 | Invoices Payment Receipts | buyer | /buyer/invoices | M5 | in |  | done |
| WF-029 | Buyer Profile Account Settings | buyer | /buyer/settings/{profile,company,addresses,team,security,notifications,region} | M2 | in | CTO D5 adds the team tab (BTEAM-01…06) | done |
| WF-030 | Help Knowledge Base Contact | buyer | /help, /help/:article; /buyer/support | M2 | in | CTO D6 customer tickets store channel `web` (BR-TKT-17, B-64) | done |
| WF-031 | Supplier Registration Step 1 Company Basic Info | supplier | /onboarding/supplier (step 1) | M1 | in |  | done |
| WF-032 | Supplier Registration Step 2 Legal Bank Details | supplier | /onboarding/supplier (step 2) | M1 | in |  | done |
| WF-033 | Supplier Registration Step 3 Factory Team Info | supplier | /onboarding/supplier (step 3) | M1 | in |  | done |
| WF-034 | Verification Center | supplier | /supplier/verification | M1 | in |  | done |
| WF-035 | Supplier Portal Dashboard | supplier | /supplier | M1 | in |  | done |
| WF-036 | Company Profile Edit | supplier | /supplier/company | M1 | in |  | done |
| WF-037 | Supplier Team Access Management | supplier | /supplier/settings/team | M1 | in |  | done |
| WF-038 | Product Management List | supplier | /supplier/products | M1 | in |  | done |
| WF-039 | Product Detail Supplier View | supplier | /supplier/products/:id | M1 | in |  | done |
| WF-040 | Add Product Multi step Form | supplier | /supplier/products/new | M1 | in |  | done |
| WF-041 | Edit Product Multi step Form | supplier | /supplier/products/:id/edit | M1 | in |  | done |
| WF-042 | Bulk Product Upload CSV Import | supplier | /supplier/products/import | M1 | in | D-10 proposed, flagged | done |
| WF-043 | Product Moderation Appeal Flow | supplier | /supplier/products/:id/appeal | M1 | in | D-10 proposed, flagged | done |
| WF-044 | Inquiries List | supplier | /supplier/inquiries | M3 | in | Response rate only with FF_SUPPLIER_METRICS (B-23) | done |
| WF-045 | Inquiry Message Detail | supplier | /supplier/inquiries/:id | M3 | in | Saved replies B-73 (FF_SAVED_REPLIES off); Convert to order M4 (SINQ-08) | done |
| WF-046 | RFQ Opportunities Supplier Facing List | supplier | /supplier/rfqs | M3 | in | Feed semantics B-72 (FF_RFQ_FEED_RULES off); templates B-08 off | done |
| WF-047 | Quotation Composer Templates | supplier | /supplier/quotations/new | M3 | in | Templates + freight B-08 (FF_QUOTATION_TEMPLATES off) | done |
| WF-048 | Quotations List History | supplier | /supplier/quotations | M3 | in | CTO D5 (1 Dec 2026): 05 §9 tabs, Revised under Submitted, Not Selected under Rejected, exact badge per row; View Order behind FF_RELEASE_M4_ORDERS | done |
| WF-049 | Supplier Orders List | supplier | /supplier/orders | M4 | in |  | done |
| WF-050 | Supplier Order Detail | supplier | /supplier/orders/:id | M4 | in |  | done |
| WF-051 | Shipping Dashboard | supplier | /supplier/shipments | M4 | in |  | done |
| WF-052 | Shipping Detail Carrier Integration View | supplier | /supplier/shipments/:id | M4 | manual | D-02 manual tracking entry + carrier links | done |
| WF-053 | Finance Settlements Ledger | supplier | /supplier/finance, /supplier/finance/settlements/:id | M5 | in |  | done |
| WF-054 | Payout Request Payment History | supplier | /supplier/finance/payouts | M5 | tracking-only | D-03 settlement/payment history only | done |
| WF-055 | Supplier Notifications Settings | supplier | /supplier/notifications, /supplier/settings/notifications | M5 | in |  | done |
| WF-056 | Admin Login | admin | /admin/sign-in | M0 | in |  | done |
| WF-057 | Admin Login 2FA Screen | admin | /admin/sign-in (2FA step) | M0 | in |  | done |
| WF-058 | Admin Dashboard | admin | /admin | M5 | in |  | done |
| WF-059 | User Management List | admin | /admin/users | M1 | in |  | done |
| WF-060 | User Management Detail Impersonation | admin | /admin/users/:id | M1 | in |  | done |
| WF-061 | Supplier Management List Filters | admin | /admin/suppliers | M1 | in |  | done |
| WF-062 | Supplier Verification Queue Detail | admin | /admin/verification/:caseId | M1 | in |  | done |
| WF-063 | Product Moderation Queue List | admin | /admin/moderation | M1 | in |  | done |
| WF-064 | Product Moderation Detail Action Panel | admin | /admin/moderation/:productId | M1 | in |  | done |
| WF-065 | Category Taxonomy Editor | admin | /admin/categories | M1 | in |  | done |
| WF-066 | HS Code Mapping Screen | admin | /admin/categories/hs-codes | M1 | in | D-10 proposed, flagged | done |
| WF-067 | RFQ Quotation Monitoring List Detail | admin | /admin/rfqs, /admin/quotations, /admin/inquiries | M3 | in | Escalate B-75 (FF_TRADE_ESCALATION off); hold B-70 (FF_TRADE_HOLD off; CTO D3: hold refused for inquiry, rfq, quotation, message rules) | done |
| WF-068 | Order Operations Monitor List Exceptions | admin | /admin/orders | M4 | in |  | done |
| WF-069 | Order Detail | admin | /admin/orders/:id | M4 | in |  | done |
| WF-070 | Shipment Monitoring Exceptions Dashboard | admin | /admin/shipments | M4 | in |  | done |
| WF-071 | Finance Settlement Operations | admin | /admin/finance | M5 | in |  | done |
| WF-072 | Dispute Management List | admin | /admin/disputes | M5 | in | D-13 shared dispute implementation | done |
| WF-073 | Dispute Detail Case Actions | admin | /admin/disputes/:id | M5 | in | D-13 shared dispute implementation | done |
| WF-074 | Audit Logs Activity History | admin | /admin/audit | M5 | in |  | done |
| WF-075 | System Settings Localization | admin | /admin/settings/system | M5 | in | D-04 build; language locked to English | done |
| WF-076 | Support Console Login SSO | support | /support/sign-in | M0 | in |  | done |
| WF-077 | Agent Dashboard | support | /support | M5 | in |  | done |
| WF-078 | Tickets List | support | /support/tickets | M5 | in |  | done |
| WF-079 | Ticket Detail | support | /support/tickets/:id | M5 | in |  | done |
| WF-080 | Ticket Assignment Queue Management | support | /support/tickets?view=queue | M5 | in |  | done |
| WF-081 | SLA Dashboard Escalation Rules | support | /support/sla | M5 | in | D-10 proposed, flagged | done |
| WF-082 | Knowledge Base List Search | support | /support/kb | M5 | in |  | done |
| WF-083 | KB Article Editor Suggested Replies | support | /support/kb/:article (edit) | M5 | in | D-10 proposed, flagged | done |
| WF-084 | Support Settings Team Management | support | /support/settings | M5 | in | D-10 proposed, flagged | done |
| WF-085 | Verification Dashboard | admin/verification | /admin/verification | M1 | in |  | done |
| WF-086 | Company Verification Review | admin/verification | /admin/verification/:caseId/review | M1 | in |  | done |
| WF-087 | Verification Resubmission Form | supplier | /supplier/verification/resubmit | M1 | in | C-12 app reassigned | done |
| WF-088 | Verification Audit Trail History | admin/verification | /admin/verification/audit (per-case history on /admin/verification/:caseId/review) | M1 | in |  | done |
| WF-089 | Compliance Policy Criteria Page | admin/verification | /legal/verification-criteria | M1 | in | D-19 DRAFT placeholder content | done |
| WF-090 | Automated Flagging Rules Editor | admin/verification | /admin/settings/verification | M1 | in | D-09 rule-based flags, no scoring | done |
| WF-091 | Order Lifecycle Map | admin/order-ops | /admin/orders/lifecycle | M4 | in |  | done |
| WF-092 | Warehouse Pick Pack Ops Dashboard | admin/order-ops | — | M4 | deferred | D-05 V2 | todo |
| WF-093 | Carrier Integration Shipping Partners Page | admin/order-ops | — | M4 | deferred | D-02 V2 | todo |
| WF-094 | AWB Creation Label Printing Screen | admin/order-ops | — | M4 | deferred | D-02 V2 | todo |
| WF-095 | Delivery Confirmation Screen | buyer | /buyer/orders/:id (confirm delivery) | M4 | in | C-12 app reassigned | done |
| WF-096 | Return Refund Request | admin/order-ops | — | M4 | deferred | D-06 refunds via dispute outcome | todo |
| WF-097 | Return Refund Management | admin/order-ops | — | M4 | deferred | D-06 | todo |
| WF-098 | Shipment Exception Incident Detail | admin/order-ops | /admin/shipments/:id | M4 | in |  | done |
| WF-099 | Finance Dashboard | admin/finance | /admin/finance | M5 | in |  | done |
| WF-100 | Invoices List Filters | admin/finance | /admin/finance/invoices | M5 | in |  | done |
| WF-101 | Invoice Detail PDF Viewer | admin/finance | /admin/finance/invoices/:id | M5 | in |  | done |
| WF-102 | Settlement Reconciliation Screen | admin/finance | /admin/finance/settlements | M5 | in |  | done |
| WF-103 | Payment Gateway Currency Rates Management | admin/finance | /admin/settings/currency | M5 | in | D-07 FX display rates only (USD/BDT) | done |
| WF-104 | Chargebacks Refunds Dispute Ledger | admin/finance | — | M5 | deferred | D-08 | todo |
| WF-105 | Dispute Intake Form | buyer/supplier | /buyer/orders/:id/dispute (+ supplier) | M5 | in | C-12 app reassigned | done |
| WF-106 | Dispute Case List | admin/disputes | /admin/disputes | M5 | in | D-13 shared dispute implementation | done |
| WF-107 | Dispute Case Detail | admin/disputes | /admin/disputes/:id | M5 | in | D-13 shared dispute implementation | done |
| WF-108 | Mediation Resolution Workspace | admin/disputes | /admin/disputes/:id?tab=mediation | M5 | in |  | done |
| WF-109 | Resolution Outcome Notifications | admin/disputes | (notification templates + /admin/disputes/:id) | M5 | in |  | done |
| WF-110 | Global Header Desktop Variant | shared | (shell: marketplace header) | M0 | in |  | done |
| WF-111 | Global Header Mobile Bottom Nav Variant | shared | (shell: mobile bottom nav, buyer only) | M0 | in |  | done |
| WF-112 | Mega Menu Category Nav Panel | shared | (shell: mega menu) | M0 | in |  | done |
| WF-113 | Global Search Overlay Results Modal | shared | (overlay: global search) | M2 | in | D-27 results need the M2 search API | done |
| WF-114 | Notifications Panel Activity Feed | shared | (panel) + /buyer/notifications | M0 | in |  | done |
| WF-115 | Account Menu Portal Switcher | shared | (menu: account + workspace switcher) | M0 | in | D-13 role-aware switcher | done |
| WF-116 | Footer Trust Partners Block | shared | (shell: footer) | M0 | in | D-18 contact placeholder | done |
| WF-117 | Toast Queue Inline Alerts Demo | shared | (component: toasts/alerts) | M0 | in |  | done |
| WF-118 | Universal Confirm Modal | shared | (component: confirm modal) | M0 | in |  | done |
| WF-119 | Unsaved Changes Warning Modal | shared | (component: unsaved-changes) | M0 | in |  | done |
| WF-120 | File Upload Library Asset Manager | shared | (component: file upload/asset manager) | M0 | in |  | done |
| WF-121 | Right side Drawer | shared | (component: drawer) | M0 | in |  | done |
| WF-122 | 404 Not Found Page | shared | (route: not-found) | M0 | in |  | done |
| WF-123 | 500 Server Error Page | shared | (route: error) | M0 | in |  | done |
| WF-124 | Maintenance Coming Soon Page | shared | (route: maintenance) | M0 | in |  | done |
| WF-125 | Design Tokens Style Guide | shared | /__styleguide (dev/staging only) | M0 | in |  | done |
| WF-126 | Component Showcase Buttons Inputs Selects Datepi | shared | /__styleguide/components | M0 | in |  | done |
| WF-127 | Table Examples Column Toggle Patterns | shared | /__styleguide/tables | M0 | in |  | done |
| WF-128 | Skeletons Loading Library | shared | /__styleguide/skeletons | M0 | in |  | done |
| WF-129 | About Us Our Story | marketplace | /about | M2 | in | D-19 DRAFT placeholder content | done |
| WF-130 | Contact Us Get in Touch | marketplace | /contact | M2 | in | D-18 contact placeholder; CTO D4 form off (FF_CONTACT_FORM_TICKETS, B-35) | done |
| WF-131 | Sign In Buyers Suppliers | shared | /auth/sign-in | M0 | in |  | done |
| WF-132 | Buyer Sign up Create Buyer Account | shared | /auth/sign-up?type=buyer → /onboarding/buyer | M0 | in |  | done |

Counts: 132 screens; M2=18, M3=12, M4=23, M5=29, M1=27, M0=23 (WF-113 moved M0 → M2 by D-27; recounted 30 Nov 2026); deferred=6 (WF-092, 093, 094, 096, 097, 104); in scope=126.
