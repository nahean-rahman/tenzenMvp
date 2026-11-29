# 03 — Information Architecture & Navigation

## Global shell

### Public marketplace header (desktop)
`[Logo] [Category ▾] [Search: Products | Suppliers ▾  ……… 🔍] [Post RFQ] [🌐 EN · USD ▾] [Sign in] [Join free (orange)]`
Below it is a category strip: Garments · Home Textiles · Jute · Leather · Footwear · Handicrafts · Agro · Light Engineering · Ceramics · Packaging · Furniture · Seafood · More

Signed in, the right side becomes `[🔔] [💬] [Avatar ▾ → Buyer dashboard, Orders, RFQs, Saved, Settings, Switch to Supplier Portal*, Sign out]`
\*Only if the user also has a supplier account.

### Portal / console shell
- **Top bar:** logo, app name chip (Buyer / Supplier / Admin / Support), global search scoped to the app, region/currency, notifications, help, avatar menu.
- **Sidebar:** charcoal, grouped sections, orange active indicator, collapsible.
- **Workspace switcher:** shows only workspaces the user has roles in. Never show "Buyer Portal" inside the Admin console (this fixes an issue in the current wireframes).

### Footer (marketplace)
Columns: **Marketplace** (Browse products, Supplier directory, Post an RFQ, Categories, Buyer guides) · **For Suppliers** (Sell on Tenzen, Verification, Seller guide, Supplier login) · **Company** (About, Careers, Press, Contact) · **Support** (Help center, Trade assurance, Dispute resolution, Report an issue) · **Policies** (Terms, Privacy, Shipping, Refund & dispute, Prohibited items)
The bottom row holds contact (support@tenzen.shop), social links, trust badges, copyright, and "Registered in Bangladesh & United States".

### Mobile
- Marketplace: compact header (logo, search icon, menu), full-screen search, hamburger drawer with categories.
- Buyer: **bottom nav**: Home · Search · RFQs · Orders · Account.
- Supplier/Admin/Support: hamburger, with the sidebar as a drawer; the top bar keeps search + notifications.

## Sitemap & routes

### A. Public marketplace
| Route | Screen |
|---|---|
| `/` | Homepage |
| `/search?q=&type=products` | Product search results |
| `/c/:category/:sub?` | Category listing |
| `/p/:slug-:id` | Product details |
| `/suppliers` | Supplier discovery |
| `/s/:slug-:id` | Supplier public profile |
| `/rfq/new` | Create RFQ (prompts login) |
| `/how-it-works`, `/trade-assurance`, `/sell` | Info pages |
| `/help`, `/help/:article` | Help center |
| `/legal/:doc` | Policies |

### B. Auth
`/auth/sign-in` · `/auth/sign-up` (account type: Buyer / Supplier) · `/auth/forgot` · `/auth/reset/:token` · `/auth/verify-email` · `/onboarding/buyer` · `/onboarding/supplier` · `/admin/sign-in` (separate, with 2FA)

### C. Buyer account `/buyer`
| Route | Screen |
|---|---|
| `/buyer` | Dashboard |
| `/buyer/inquiries`, `/:id` | Inquiries list / thread |
| `/buyer/rfqs`, `/new`, `/:id`, `/:id/compare` | RFQ list, create, detail, compare quotations |
| `/buyer/quotations` | All received quotations |
| `/buyer/orders`, `/:id` | Orders list / detail |
| `/buyer/shipments/:id` | Shipment tracking |
| `/buyer/saved` | Saved products & suppliers (tabs) |
| `/buyer/recent` | Recently viewed |
| `/buyer/notifications` | Notification center |
| `/buyer/settings/{profile,company,addresses,security,notifications,region}` | Settings |
| `/buyer/support` | My tickets |

### D. Supplier portal `/supplier`
| Section | Routes |
|---|---|
| Dashboard | `/supplier` |
| Company | `/supplier/company`, `/supplier/company/preview` |
| Verification | `/supplier/verification` |
| Products | `/supplier/products`, `/new`, `/:id/edit`, `/:id` (history) |
| Inquiries | `/supplier/inquiries`, `/:id` |
| RFQ Marketplace | `/supplier/rfqs`, `/:id`, `/saved` |
| Quotations | `/supplier/quotations`, `/new`, `/:id` |
| Orders | `/supplier/orders`, `/:id` |
| Shipping | `/supplier/shipments`, `/:id` |
| Finance | `/supplier/finance`, `/settlements/:id`, `/invoices` |
| Notifications | `/supplier/notifications` |
| Settings | `/supplier/settings/{profile,security,team,notifications}` |
| Support | `/supplier/support` |

Sidebar groups: **Overview** (Dashboard) · **Sell** (Products, Inquiries, RFQ Marketplace, Quotations) · **Fulfil** (Orders, Shipping) · **Money** (Finance) · **Company** (Profile, Verification, Team) · **Help**.

### E. Admin console `/admin`
| Section | Routes |
|---|---|
| Dashboard | `/admin` |
| Users | `/admin/users?type=buyer|supplier|staff`, `/:id` |
| Suppliers | `/admin/suppliers`, `/:id` |
| Verification | `/admin/verification`, `/:caseId` |
| Product Moderation | `/admin/moderation`, `/:productId` |
| Categories | `/admin/categories` |
| Trade Monitoring | `/admin/inquiries`, `/admin/rfqs`, `/admin/quotations` |
| Orders | `/admin/orders`, `/:id` |
| Shipments | `/admin/shipments`, `/:id` |
| Finance | `/admin/finance`, `/settlements`, `/invoices`, `/exceptions` |
| Disputes | `/admin/disputes`, `/:id` |
| Audit Logs | `/admin/audit` |
| Settings | `/admin/settings/{roles,staff,notifications,marketplace,orders,verification,categories,system,security}` |

Sidebar groups: **Overview** · **Trust** (Verification, Moderation, Disputes) · **Marketplace** (Users, Suppliers, Categories) · **Trade** (Inquiries, RFQs, Quotations) · **Operations** (Orders, Shipments) · **Finance** · **System** (Audit, Settings).

### F. Support console `/support`
`/support` (dashboard) · `/support/tickets?view=` · `/support/tickets/new` · `/support/tickets/:id` · `/support/kb`, `/support/kb/:article` · `/support/search` (customer/order/RFQ/shipment lookup)

## Cross-linking rules
- Every ID shown anywhere (`ORD-24018`) is a link to its detail page in the viewer's own app.
- Detail pages show a **context rail**: related buyer, supplier, product, order, shipment, tickets and disputes.
- Notifications deep-link to the exact object and tab.
- Breadcrumbs on every detail page.
- Admin and Support can "View as" (read-only preview) the buyer or supplier view of an object.
