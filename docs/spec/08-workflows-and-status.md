# 08 — Workflows & Status Machines

The single source of truth for every status in the product. UI labels, API enums and badge colors must match this file.

---

## A. End-to-end journeys (acceptance flows)

### Flow 1: Product → Inquiry → Quote → Order → Delivery → Clearance
| # | Actor | Step | Screen | Result |
|---|---|---|---|---|
| 1 | Buyer | Searches "jute shopping bag" | `/search` | Results |
| 2 | Buyer | Opens product | `/p/…` | Product detail |
| 3 | Buyer | Views supplier | `/s/…` | Supplier profile |
| 4 | Buyer | **Send inquiry** | Inquiry modal | Inquiry `Sent` |
| 5 | Supplier | Replies | `/supplier/inquiries/:id` | Inquiry `Replied` |
| 6 | Buyer | **Request quotation** | Inquiry thread | Supplier notified |
| 7 | Supplier | Sends quotation | Quotation form | Quotation `Submitted`, inquiry `Quoted` |
| 8 | Buyer | Compares (with other quotes) | `/buyer/quotations` / compare | — |
| 9 | Buyer | **Accept quotation** | Confirm modal | Quotation `Accepted` → Order `Pending Supplier Acceptance` |
| 10 | Supplier | **Accept order** | `/supplier/orders/:id` | Order `Accepted` → `Processing` |
| 11 | Supplier | Mark ready, ship, add tracking | `/supplier/shipments/:id` | `Ready for Shipment` → `Shipped` → `In Transit` |
| 12 | Buyer | Tracks | `/buyer/shipments/:id` | — |
| 13 | Buyer | **Confirm delivery** | Order/shipment | `Delivered` |
| 14 | Finance | Clears payment | `/admin/finance` | `Payment Cleared` |
| 15 | System | Closes | — | `Completed`, both sides see clearance |

### Flow 2: RFQ → many quotes → revision → award → order
Buyer creates RFQ → `Published` → matching suppliers notified → suppliers view in the RFQ marketplace → submit quotations → buyer compares → **Request revision** on one (quotation `Revision Requested` → supplier submits v2) → buyer **Accepts** → RFQ `Awarded`, other quotes `Not Selected` → order created `Pending Supplier Acceptance` → continue as Flow 1 step 10.

### Flow 3: Supplier lifecycle
Register → verify email → company profile → upload documents → verification `Submitted` → admin review (`In Review` / `Info Requested` → resubmit) → `Approved` (Verified badge) → add products → submit → moderation `Pending Review` → `Approved` (live) → handle inquiries → quote RFQs → accept orders → prepare shipment → add tracking → update statuses → follow clearance → settlement `Paid`.

### Flow 4: Admin operations
Verification queue → review docs → approve/reject → moderation queue → approve/reject products → monitor inquiries/RFQs (escalate stale) → monitor orders/shipments (delayed, missing tracking) → handle disputes → review support escalations → audit activity.

---

## B. Order lifecycle (fixed)
```
Draft → Pending Supplier Acceptance → Accepted → Processing → Ready for Shipment
      → Shipped → In Transit → Delivered → Payment Cleared → Completed
```
Side exits: `Cancelled` (before Processing), `Rejected` (by supplier at acceptance), `On Hold` (admin), `Disputed` (flag, not a step: the order keeps its step + a dispute badge).

| Status | Badge | Who moves it forward | Buyer actions | Supplier actions | Admin actions |
|---|---|---|---|---|---|
| Draft | Neutral | Buyer | Edit, Submit, Delete | — | View |
| Pending Supplier Acceptance | Orange | Supplier | Cancel, Message | **Accept**, Reject (reason), Request changes | Extend, Cancel |
| Accepted | Info | Supplier | Message | Start processing, upload PI | Hold |
| Processing | Info | Supplier | Message, view progress | Update progress, docs, **Mark ready** | Hold, flag delay |
| Ready for Shipment | Info | Supplier | — | Create shipment | — |
| Shipped | Info | Supplier/Carrier | Track | **Add tracking** | — |
| In Transit | Info | Carrier | Track, Report problem | Update status, report delay | Monitor |
| Delivered | Success | Buyer | **Confirm delivery**, Report problem | Remind buyer | Mark delivered (evidence) |
| Payment Cleared | Success | Finance | View receipt | View settlement | Settle |
| Completed | Success | System | Review supplier, reorder | — | — |

Auto rules (configurable): Pending acceptance > 5 days → auto-cancel with notice. Delivered + no confirmation in 7 days and no dispute → auto-confirm. Delivery confirmed + no dispute in 3 days → eligible for clearance.

## C. Inquiry
`Sent → Awaiting Supplier → Replied → Quoted → Closed` (+ `Converted to RFQ`, `Converted to Order`)

## D. RFQ
`Draft → Published → Quotes Received → Shortlisted → Awarded → Closed`
Side: `Expired` (deadline passed, no award), `Cancelled` (by buyer), `Removed` (admin, policy).

## E. Quotation
`Draft → Submitted → (Revision Requested → Revised) → Accepted | Rejected | Not Selected | Expired | Withdrawn`
- Validity date passes → `Expired`.
- Withdraw only from `Submitted` / `Revised`.

## F. Product (moderation)
`Draft → Pending Review → Approved (Live) | Rejected | Changes Requested → Archived`
Edits to a live product create a **revision** in Pending Review; the live version stays visible.

## G. Supplier verification (case)
`Not Started → Submitted → In Review → (Info Requested ↔ Resubmitted) → Approved | Rejected → Escalated (optional)`
Document status: `Not Uploaded · Pending Review · Approved · Rejected · Info Requested · Expiring · Expired`.
Supplier account: `Pending Email · Active · Suspended · Deactivated`.

## H. Shipment
`Preparing → Ready → Booked → Picked Up → At Origin Port → Departed → In Transit → Arrived → Customs Cleared → Out for Delivery → Delivered`
Flags: `Delayed` (with reason + new ETA), `Missing Tracking`, `Exception` (customs hold, lost, damaged).
Mapping to order: Ready ↔ Ready for Shipment; Picked Up/Departed ↔ Shipped; In Transit…Out for Delivery ↔ In Transit; Delivered ↔ Delivered.

## I. Payment & settlement
Order payment: `Awaiting Payment → Payment Received → Pending Clearance → Cleared → Settled` (+ `On Hold`, `Refunded`, `Partially Refunded`).
Settlement batch: `Scheduled → Processing → Paid | Failed (→ Retry)`.

## J. Dispute
`Open → Investigating → Waiting for Information → Resolved → Closed`
Resolution decisions: Full refund · Partial refund · Replacement · Claim rejected · Mutual agreement. An open dispute **holds clearance**.

## K. Support ticket
`Open → Assigned → Pending → Resolved → Closed` (+ Reopened → Assigned).

---

## L. Notifications matrix (trigger → recipients)
| Event | Buyer | Supplier | Admin/Staff |
|---|---|---|---|
| New inquiry | — | ✓ | — |
| Inquiry reply | ✓ | — | — |
| RFQ published (matching) | — | ✓ | — |
| Quotation received / revised | ✓ | — | — |
| Revision requested / quote accepted / rejected | — | ✓ | — |
| Order created / accepted / rejected | ✓ | ✓ | Ops (rejected) |
| Shipment status / delay / tracking added | ✓ | — | Ops (delay) |
| Delivery confirmed | — | ✓ | Finance |
| Payment cleared / settlement paid | ✓ | ✓ | Finance |
| Verification decision / info requested / doc expiring | — | ✓ | Verification |
| Product approved / rejected / changes requested | — | ✓ | — |
| Dispute opened / updated / resolved | ✓ | ✓ | Disputes |
| Ticket reply / status | ✓ | ✓ | Support |
| System alert | — | — | Super Admin |
