# Tenzen.shop MVP — Build Docs

The product, design and engineering source of truth for the Tenzen.shop MVP: a Bangladesh-based global B2B import/export marketplace connecting verified Bangladeshi manufacturers, suppliers, traders and exporters with international buyers (mainly USA and Europe) and domestic buyers.

> Naming: the original brief says "Tenseness.shop". These docs use **Tenzen.shop**, the live brand name.

## How to use these docs

| If you are… | Start with | Then read |
|---|---|---|
| New to the project | 01 Product Overview | 03 Information Architecture, 08 Workflows |
| Designer | 02 Design System | 04–07 screen specs, 10 UX States & Responsive |
| Frontend engineer | 02 Design System, 03 IA | 10 UX States, 04–07 |
| Backend engineer | 09 Data Model | 08 Workflows, 12 Roles & Permissions |
| PM / QA | 13 Build Roadmap | 08 Workflows (acceptance flows), 10 State matrix |
| Content / seeding | 11 Sample Data | 09 Data Model |

## Document index

| # | File | What it covers |
|---|---|---|
| 00 | README | This index, glossary, conventions |
| 01 | product-overview | Vision, users, goals, scope, principles |
| 02 | design-system | Tokens, type, spacing, grid, breakpoints, components |
| 03 | information-architecture | Sitemap, routes, navigation for all 4 apps |
| 04 | buyer-experience | Public marketplace + buyer account screens |
| 05 | supplier-portal | Supplier/merchant portal screens |
| 06 | admin-console | Admin & operations console screens |
| 07 | support-console | Support & ticketing workspace |
| 08 | workflows-and-status | End-to-end journeys + every status machine |
| 09 | data-model | Entities, fields, relationships |
| 10 | ux-states-responsive | State matrix, responsive rules, accessibility |
| 11 | sample-data | Realistic seed data (no lorem ipsum) |
| 12 | roles-permissions | RBAC matrix for every role |
| 13 | build-roadmap | Phases, milestones, Definition of Done |

## The four apps

1. **Marketplace + Buyer** (`/`, `/buyer/*`): public discovery and the buyer account.
2. **Supplier Portal** (`/supplier/*`): verification, catalog, quotes, orders, shipping, finance.
3. **Admin Console** (`/admin/*`): verification, moderation, operations, finance, disputes, audit.
4. **Support Console** (`/support/*`): ticketing workspace for support agents.

All four share one design system, one component library and one data model.

## Glossary

| Term | Meaning |
|---|---|
| **Inquiry** | A buyer's message to a supplier about a specific product. Lightweight, conversational. |
| **RFQ** | Request for Quotation. A buyer's structured requirement, open to many suppliers. |
| **Quotation** | A supplier's priced offer, in response to an inquiry or an RFQ. |
| **MOQ** | Minimum Order Quantity. |
| **Incoterms** | Shipping terms (FOB, CIF, EXW, DDP, etc.). |
| **Verification** | Admin review of a supplier's legal and business documents. Unlocks the "Verified" badge. |
| **Moderation** | Admin review of a product listing before it goes public. |
| **Payment clearance** | Release of buyer funds to the supplier after delivery is confirmed. |
| **Settlement** | The payout record to a supplier for one or more cleared orders. |
| **Dispute** | A formal issue raised on an order, handled by admin. |
| **Ticket** | A support request handled in the Support Console. |

## Conventions

- **Status names** are fixed. Use them exactly as written in 08 Workflows.
- **IDs** use prefixes: `ORD-`, `RFQ-`, `INQ-`, `QT-`, `SHP-`, `TKT-`, `DSP-`, `SUP-`, `BUY-`, `PRD-`, `INV-`, `STL-`.
- **Money** is stored in minor units with an ISO currency; the default display currency is USD, and BDT is supported.
- **Dates** are shown as `24 Nov 2026`, stored as UTC ISO 8601.
- Every screen spec lists **Purpose → Layout → Content → Actions → States → Mobile**.
