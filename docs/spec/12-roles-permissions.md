# 12 — Roles & Permissions

Enforce on the server, and also hide or disable in the UI (a disabled control gets a tooltip explaining why). Every write is audit-logged.

Legend: **F** full · **E** edit · **V** view · **—** none · **M** masked (amounts hidden)

## Buyer company roles
| Capability | Owner | Manager | Viewer |
|---|---|---|---|
| Company profile & team | F | V | V |
| Inquiries / RFQs | F | F | V |
| Accept quotations / place orders | F | F | — |
| Confirm delivery / open disputes | F | F | — |
| Invoices & payments | F | V | V |

## Supplier company roles
| Capability | Owner | Manager | Sales | Logistics | Finance | Viewer |
|---|---|---|---|---|---|---|
| Company profile & verification | F | E | V | V | V | V |
| Team & permissions | F | — | — | — | — | — |
| Products | F | F | E | V | V | V |
| Inquiries & RFQs | F | F | F | V | — | V |
| Quotations (submit/withdraw) | F | F | F | — | V | V |
| Orders (accept/reject) | F | F | E | V | V | V |
| Shipments & tracking | F | F | V | F | V | V |
| Finance & settlements | F | V | — | — | F | — |
| Disputes (respond) | F | F | E | E | V | — |

## Staff roles (Admin & Support consoles)
| Capability | Super Admin | Verification | Moderator | Operations | Finance | Disputes | Support |
|---|---|---|---|---|---|---|---|
| Dashboard | F | V | V | V | V | V | V (support) |
| Users: view | F | V | V | V | V | V | V |
| Users: suspend / reset access | F | — | — | E | — | — | reset link only |
| Staff & roles | F | — | — | — | — | — | — |
| Suppliers: approve / suspend | F | F | — | V | V | V | V |
| Verification queue & documents | F | F | V | V | — | V | V |
| Product moderation | F | V | F | V | — | V | V |
| Categories & taxonomy | F | — | F | — | — | — | — |
| Inquiry / RFQ / quote monitoring | F | V | E (flag) | F | — | V | V |
| Orders: view | F | V | V | F | V | F | V |
| Orders: manual intervention | F | — | — | F | — | E (hold) | — |
| Shipments | F | — | — | F | V | V | V |
| Finance: amounts | F | M | M | M | F | V | M |
| Finance: clear / settle / export | F | — | — | — | F | — | — |
| Disputes: own & decide | F | — | — | V | V (refund exec) | F | V |
| Support tickets | F | E (own category) | E (own category) | E | E | E | F |
| Audit logs | F | V (own area) | V (own area) | V | V | V | — |
| Settings | F | Verification reqs | Categories | Orders | Marketplace fees | — | — |

## Rules
- Two-person rule (configurable): settlements above $50,000 need a second Finance approval.
- Impersonation (view-as) is Super Admin + Support only, read-only, banner shown, logged.
- 2FA is mandatory for all staff; session timeout is 30 min for staff and 7 days for buyers/suppliers (remember me).
- Suspended suppliers: products hidden, open RFQ quotes withdrawn, active orders continue under Ops watch.
