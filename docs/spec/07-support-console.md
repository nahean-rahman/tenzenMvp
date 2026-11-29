# 07 — Customer Support & Ticketing Console

A dedicated workspace for Support Agents (and Admins). Same shell as Admin, with a support-specific sidebar: Dashboard · My tickets · All tickets · Unassigned · Knowledge base · Customer lookup.

## Support dashboard `/support`
- KPIs: Open · Unassigned · **SLA at risk** · SLA breached · Resolved today · Avg first response · CSAT (placeholder).
- My queue (top 10 by SLA urgency).
- Tickets by category (bar) · Volume trend (line).
- Escalations awaiting me.

## Ticket list `/support/tickets`
Saved views: My open · Unassigned · Urgent · SLA at risk · Pending customer · Resolved (7d) · All.
Columns: ID, subject, requester (buyer/supplier badge), category, priority, status, assignee, **SLA indicator**, related object, updated.
Bulk: assign, change priority, merge, close.

## Ticket categories
Account & login · Verification · Product listing · Inquiry/RFQ · Quotation · Order · Shipment · Payment & settlement · Dispute-related · Technical issue · Feedback · Other

## Priority & SLA
| Priority | First response | Resolution target |
|---|---|---|
| Urgent | 1h | 8h |
| High | 4h | 24h |
| Medium | 8h | 3 business days |
| Low | 24h | 5 business days |

SLA indicator: green (on track) → amber (≤ 25% time left, "At risk") → red ("Breached"). It pauses while status = Pending (waiting on the customer).

## Statuses
**Open → Assigned → Pending → Resolved → Closed**
- Pending = waiting on the customer or a third party.
- Resolved auto-closes after 5 days with no reply. A customer reply reopens it to Assigned.
- **Reopen ticket** is available on Resolved/Closed (Closed reopen within 30 days, otherwise a new linked ticket is created).

## Ticket detail `/support/tickets/:id`
- **Header:** subject, ID, status, priority, category, SLA timer, assignee; actions: Assign, Change status, Escalate (to Ops / Finance / Verification / Disputes, creating a linked case), Merge, Close.
- **Center:** conversation with tabs **Reply to customer** / **Internal note** (yellow, never visible to the customer); attachments; canned responses; macro insert.
- **Right rail:** requester card (buyer/supplier, company, country, verification, account status), **related records** (order, shipment, RFQ, inquiry: linkable via search), previous tickets, **knowledge base panel** (suggested articles by category; one click inserts a link into the reply).
- **Activity timeline:** created, assigned, status changes, SLA events, escalations.
- **Resolution summary** (required to resolve): resolution type (Answered / Fixed / Escalated & resolved / Duplicate / Won't fix) + summary text.

## Create ticket `/support/tickets/new`
Requester search (buyer, supplier, by email/company/ID), channel (Email, Phone, Chat, Internal), category, priority, subject, description, attachments, related object search (order, RFQ, inquiry, shipment ID).
Buyers and suppliers also create tickets from `/buyer/support` and `/supplier/support` (simplified form: category, subject, description, related order).

## Customer lookup `/support/search`
Universal search across buyer, supplier, order, RFQ, inquiry, shipment, ticket → result groups → quick view drawer.

## States
- Empty: "No tickets in this view. Nice work."
- Loading: table skeleton.
- Error: "Couldn't load tickets" + Retry.
- Permission: agents can't see finance amounts (masked) or edit orders; the escalation is how they reach those teams.
