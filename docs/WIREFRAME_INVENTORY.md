# Wireframe inventory

Source: the approved wireframe artifact "Tenzen.shop V1 Wireframes" (file list verified 29 Nov 2026: 132 screens WF-001…WF-132, plus `Main.dc.html`, which is an index canvas). The files are bundled in `design/wireframes/` and checksummed in `design/MANIFEST.sha256`.

Owner: product-analyst. Kickoff confirms App and Route, replaces every `ruling-needed` scope with the founder's ruling (`in` | `tracking-only` | `manual` | `deferred`), and confirms the milestone. `scripts/trace-check.mjs` parses this table, so keep the column names.

| WF-ID | Name | App | Route | Milestone | Scope | Ruling | Status |
|---|---|---|---|---|---|---|---|
| WF-001 | Homepage | marketplace |  | M2 | in |  | todo |
| WF-002 | Category Landing | marketplace |  | M2 | in |  | todo |
| WF-003 | Product Discovery Grid View | marketplace |  | M2 | in |  | todo |
| WF-004 | Product Discovery List View | marketplace |  | M2 | in |  | todo |
| WF-005 | Product Card Preview | marketplace |  | M2 | in |  | todo |
| WF-006 | Product Detail | marketplace |  | M2 | in |  | todo |
| WF-007 | Product Detail Mobile Sticky Action Variant | marketplace |  | M2 | in |  | todo |
| WF-008 | Supplier Discovery List Grid | marketplace |  | M2 | in |  | todo |
| WF-009 | Supplier Profile | marketplace |  | M2 | in |  | todo |
| WF-010 | Featured Collections Promotional Landing | marketplace |  | M2 | in |  | todo |
| WF-011 | Trending Featured Suppliers Hub | marketplace |  | M2 | in |  | todo |
| WF-012 | Saved Products Wishlist | buyer |  | M2 | in |  | todo |
| WF-013 | Saved Searches Saved Filters | buyer |  | M2 | in |  | todo |
| WF-014 | RFQ Create Step 1 Product Qty | buyer |  | M3 | in |  | todo |
| WF-015 | RFQ Create Step 2 Terms Incoterm Attachments | buyer |  | M3 | in |  | todo |
| WF-016 | RFQ Marketplace | buyer |  | M3 | in |  | todo |
| WF-017 | RFQ Detail Thread | buyer |  | M3 | in |  | todo |
| WF-018 | Quotation Comparison | buyer |  | M3 | in |  | todo |
| WF-019 | Inquiry Message Thread | buyer |  | M3 | in |  | todo |
| WF-020 | Cart Direct Supplier Checkout Entry | buyer |  | M4 | ruling-needed |  | todo |
| WF-021 | Checkout Review Shipping Options | buyer |  | M4 | ruling-needed |  | todo |
| WF-022 | Checkout Payment Confirm | buyer |  | M4 | ruling-needed |  | todo |
| WF-023 | Order Confirmation | buyer |  | M4 | ruling-needed |  | todo |
| WF-024 | Buyer Dashboard | buyer |  | M4 | in |  | todo |
| WF-025 | Buyer Orders List | buyer |  | M4 | in |  | todo |
| WF-026 | Buyer Order Detail | buyer |  | M4 | in |  | todo |
| WF-027 | Shipment Tracking | buyer |  | M4 | in |  | todo |
| WF-028 | Invoices Payment Receipts | buyer |  | M5 | in |  | todo |
| WF-029 | Buyer Profile Account Settings | buyer |  | M2 | in |  | todo |
| WF-030 | Help Knowledge Base Contact | buyer |  | M2 | in |  | todo |
| WF-031 | Supplier Registration Step 1 Company Basic Info | supplier |  | M1 | in |  | todo |
| WF-032 | Supplier Registration Step 2 Legal Bank Details | supplier |  | M1 | in |  | todo |
| WF-033 | Supplier Registration Step 3 Factory Team Info | supplier |  | M1 | in |  | todo |
| WF-034 | Verification Center | supplier |  | M1 | in |  | todo |
| WF-035 | Supplier Portal Dashboard | supplier |  | M1 | in |  | todo |
| WF-036 | Company Profile Edit | supplier |  | M1 | in |  | todo |
| WF-037 | Supplier Team Access Management | supplier |  | M1 | in |  | todo |
| WF-038 | Product Management List | supplier |  | M1 | in |  | todo |
| WF-039 | Product Detail Supplier View | supplier |  | M1 | in |  | todo |
| WF-040 | Add Product Multi step Form | supplier |  | M1 | in |  | todo |
| WF-041 | Edit Product Multi step Form | supplier |  | M1 | in |  | todo |
| WF-042 | Bulk Product Upload CSV Import | supplier |  | M1 | in |  | todo |
| WF-043 | Product Moderation Appeal Flow | supplier |  | M1 | in |  | todo |
| WF-044 | Inquiries List | supplier |  | M3 | in |  | todo |
| WF-045 | Inquiry Message Detail | supplier |  | M3 | in |  | todo |
| WF-046 | RFQ Opportunities Supplier Facing List | supplier |  | M3 | in |  | todo |
| WF-047 | Quotation Composer Templates | supplier |  | M3 | in |  | todo |
| WF-048 | Quotations List History | supplier |  | M3 | in |  | todo |
| WF-049 | Supplier Orders List | supplier |  | M4 | in |  | todo |
| WF-050 | Supplier Order Detail | supplier |  | M4 | in |  | todo |
| WF-051 | Shipping Dashboard | supplier |  | M4 | in |  | todo |
| WF-052 | Shipping Detail Carrier Integration View | supplier |  | M4 | ruling-needed |  | todo |
| WF-053 | Finance Settlements Ledger | supplier |  | M5 | in |  | todo |
| WF-054 | Payout Request Payment History | supplier |  | M5 | ruling-needed |  | todo |
| WF-055 | Supplier Notifications Settings | supplier |  | M5 | in |  | todo |
| WF-056 | Admin Login | admin |  | M0 | in |  | todo |
| WF-057 | Admin Login 2FA Screen | admin |  | M0 | in |  | todo |
| WF-058 | Admin Dashboard | admin |  | M5 | in |  | todo |
| WF-059 | User Management List | admin |  | M1 | in |  | todo |
| WF-060 | User Management Detail Impersonation | admin |  | M1 | in |  | todo |
| WF-061 | Supplier Management List Filters | admin |  | M1 | in |  | todo |
| WF-062 | Supplier Verification Queue Detail | admin |  | M1 | in |  | todo |
| WF-063 | Product Moderation Queue List | admin |  | M1 | in |  | todo |
| WF-064 | Product Moderation Detail Action Panel | admin |  | M1 | in |  | todo |
| WF-065 | Category Taxonomy Editor | admin |  | M1 | in |  | todo |
| WF-066 | HS Code Mapping Screen | admin |  | M1 | in |  | todo |
| WF-067 | RFQ Quotation Monitoring List Detail | admin |  | M3 | in |  | todo |
| WF-068 | Order Operations Monitor List Exceptions | admin |  | M4 | in |  | todo |
| WF-069 | Order Detail | admin |  | M4 | in |  | todo |
| WF-070 | Shipment Monitoring Exceptions Dashboard | admin |  | M4 | in |  | todo |
| WF-071 | Finance Settlement Operations | admin |  | M5 | in |  | todo |
| WF-072 | Dispute Management List | admin |  | M5 | in |  | todo |
| WF-073 | Dispute Detail Case Actions | admin |  | M5 | in |  | todo |
| WF-074 | Audit Logs Activity History | admin |  | M5 | in |  | todo |
| WF-075 | System Settings Localization | admin |  | M5 | ruling-needed |  | todo |
| WF-076 | Support Console Login SSO | support |  | M0 | in |  | todo |
| WF-077 | Agent Dashboard | support |  | M5 | in |  | todo |
| WF-078 | Tickets List | support |  | M5 | in |  | todo |
| WF-079 | Ticket Detail | support |  | M5 | in |  | todo |
| WF-080 | Ticket Assignment Queue Management | support |  | M5 | in |  | todo |
| WF-081 | SLA Dashboard Escalation Rules | support |  | M5 | in |  | todo |
| WF-082 | Knowledge Base List Search | support |  | M5 | in |  | todo |
| WF-083 | KB Article Editor Suggested Replies | support |  | M5 | in |  | todo |
| WF-084 | Support Settings Team Management | support |  | M5 | in |  | todo |
| WF-085 | Verification Dashboard | admin/verification |  | M1 | in |  | todo |
| WF-086 | Company Verification Review | admin/verification |  | M1 | in |  | todo |
| WF-087 | Verification Resubmission Form | admin/verification |  | M1 | in |  | todo |
| WF-088 | Verification Audit Trail History | admin/verification |  | M1 | in |  | todo |
| WF-089 | Compliance Policy Criteria Page | admin/verification |  | M1 | in |  | todo |
| WF-090 | Automated Flagging Rules Editor | admin/verification |  | M1 | ruling-needed |  | todo |
| WF-091 | Order Lifecycle Map | admin/order-ops |  | M4 | in |  | todo |
| WF-092 | Warehouse Pick Pack Ops Dashboard | admin/order-ops |  | M4 | ruling-needed |  | todo |
| WF-093 | Carrier Integration Shipping Partners Page | admin/order-ops |  | M4 | ruling-needed |  | todo |
| WF-094 | AWB Creation Label Printing Screen | admin/order-ops |  | M4 | ruling-needed |  | todo |
| WF-095 | Delivery Confirmation Screen | admin/order-ops |  | M4 | in |  | todo |
| WF-096 | Return Refund Request | admin/order-ops |  | M4 | ruling-needed |  | todo |
| WF-097 | Return Refund Management | admin/order-ops |  | M4 | ruling-needed |  | todo |
| WF-098 | Shipment Exception Incident Detail | admin/order-ops |  | M4 | in |  | todo |
| WF-099 | Finance Dashboard | admin/finance |  | M5 | in |  | todo |
| WF-100 | Invoices List Filters | admin/finance |  | M5 | in |  | todo |
| WF-101 | Invoice Detail PDF Viewer | admin/finance |  | M5 | in |  | todo |
| WF-102 | Settlement Reconciliation Screen | admin/finance |  | M5 | in |  | todo |
| WF-103 | Payment Gateway Currency Rates Management | admin/finance |  | M5 | ruling-needed |  | todo |
| WF-104 | Chargebacks Refunds Dispute Ledger | admin/finance |  | M5 | ruling-needed |  | todo |
| WF-105 | Dispute Intake Form | admin/disputes |  | M5 | in |  | todo |
| WF-106 | Dispute Case List | admin/disputes |  | M5 | in |  | todo |
| WF-107 | Dispute Case Detail | admin/disputes |  | M5 | in |  | todo |
| WF-108 | Mediation Resolution Workspace | admin/disputes |  | M5 | in |  | todo |
| WF-109 | Resolution Outcome Notifications | admin/disputes |  | M5 | in |  | todo |
| WF-110 | Global Header Desktop Variant | shared |  | M0 | in |  | todo |
| WF-111 | Global Header Mobile Bottom Nav Variant | shared |  | M0 | in |  | todo |
| WF-112 | Mega Menu Category Nav Panel | shared |  | M0 | in |  | todo |
| WF-113 | Global Search Overlay Results Modal | shared |  | M0 | in |  | todo |
| WF-114 | Notifications Panel Activity Feed | shared |  | M0 | in |  | todo |
| WF-115 | Account Menu Portal Switcher | shared |  | M0 | in |  | todo |
| WF-116 | Footer Trust Partners Block | shared |  | M0 | in |  | todo |
| WF-117 | Toast Queue Inline Alerts Demo | shared |  | M0 | in |  | todo |
| WF-118 | Universal Confirm Modal | shared |  | M0 | in |  | todo |
| WF-119 | Unsaved Changes Warning Modal | shared |  | M0 | in |  | todo |
| WF-120 | File Upload Library Asset Manager | shared |  | M0 | in |  | todo |
| WF-121 | Right side Drawer | shared |  | M0 | in |  | todo |
| WF-122 | 404 Not Found Page | shared |  | M0 | in |  | todo |
| WF-123 | 500 Server Error Page | shared |  | M0 | in |  | todo |
| WF-124 | Maintenance Coming Soon Page | shared |  | M0 | in |  | todo |
| WF-125 | Design Tokens Style Guide | shared |  | M0 | in |  | todo |
| WF-126 | Component Showcase Buttons Inputs Selects Datepi | shared |  | M0 | in |  | todo |
| WF-127 | Table Examples Column Toggle Patterns | shared |  | M0 | in |  | todo |
| WF-128 | Skeletons Loading Library | shared |  | M0 | in |  | todo |
| WF-129 | About Us Our Story | marketplace |  | M2 | in |  | todo |
| WF-130 | Contact Us Get in Touch | marketplace |  | M2 | in |  | todo |
| WF-131 | Sign In Buyers Suppliers | shared |  | M0 | in |  | todo |
| WF-132 | Buyer Sign up Create Buyer Account | shared |  | M0 | in |  | todo |

Counts: 132 screens; M0=24, M1=27, M2=17, M3=12, M4=23, M5=29; ruling-needed=15.
