# 06 — Admin & Operations Console

Secure enterprise console. Charcoal sidebar, **orange active states**, dense tables, right-side detail drawers, `⌘K` command search. Every write action is permission-checked (see 12) and audit-logged (see §13).

---

## 1. Admin login `/admin/sign-in`
Email + password → **2FA step** (6-digit TOTP, "Trust this device for 30 days", backup code link) → console.
States: wrong credentials (generic), account locked, **session timeout** modal ("You were signed out after 30 minutes of inactivity" → Sign in again, return to page), **access denied** page (403: "You don't have access to Finance. Ask a Super Admin." + Go to dashboard), password reset via email.

## 2. Admin dashboard `/admin`
**KPI row 1 (marketplace):** Total buyers · Total suppliers · Verified suppliers · Approved products · Open RFQs · Active orders.
**KPI row 2 (needs attention, each links to a filtered queue):** Pending verification · Products awaiting moderation · Shipments in transit / delayed · Open support tickets (SLA at risk) · Open disputes · Payments pending clearance.
**Charts:** Gross trade value (monthly, line) · Orders by status (bar) · New buyers vs suppliers (line) · Top categories by RFQ volume (bar) · Buyer countries (bar/table).
**Payment clearance overview:** pending / cleared / exceptions amounts.
**Recent activity** (audit stream) · **System alerts** (failed settlement, document expiries, unusual activity, job failures).
Filters: date range (7d / 30d / 90d / custom), currency.

## 3. User management `/admin/users`
Tabs: Buyers · Suppliers · Staff.
Columns: name, company, email, country, type/role, account status (Active / Pending email / Suspended / Deactivated), verification status, joined, last active.
Filters: status, country, verification, role, date. Bulk: export CSV, suspend (confirm).
**User detail:** profile, company, account status, verification, activity history, sessions/devices, linked records (orders, RFQs, tickets).
Actions: Suspend / Reactivate (reason required) · Reset access (send reset link, revoke sessions, reset 2FA) · Assign role & permissions (staff only) · Impersonate (view-as, read-only, logged).

## 4. Supplier management `/admin/suppliers`
Directory with: supplier, type, location, verification level, products (approved/total), orders, inquiries (30d), response rate, status, risk flags.
**Supplier detail tabs:** Overview · Verification · Products · Orders · Inquiries & RFQs · Documents · Activity timeline · Notes.
Actions: **Approve** · Reject · Suspend · Reactivate · Request more information (template + custom message, sets "Info requested") · Change verification level · Add internal note.

## 5. Verification & compliance `/admin/verification`
**Queue:** tabs New · In review · Info requested · Escalated · Expiring docs · Completed. Columns: case ID, supplier, level requested, docs count, submitted, SLA (age with color), assignee.
**Review workspace (3-pane):**
- Left: checklist (each document + company field) with status.
- Center: **document preview** (PDF/image viewer: zoom, rotate, page nav) with extracted fields beside it (license no., expiry, name) to compare against the supplier-entered data.
- Right: supplier info summary, compliance notes, verification history.
Per document: **Approve** · **Reject with reason** (reason codes: Illegible, Expired, Name mismatch, Wrong document, Suspected tampering, Other + note) · **Request additional information**.
Case actions: Approve level, Escalate (to senior/compliance lead, with reason), Assign, Add compliance note.
**Expired documents** view: auto-flags docs past expiry → sends notices to the supplier, and can auto-downgrade the badge after a grace period (configurable).

## 6. Product moderation `/admin/moderation`
Queue: product, supplier, category, submitted, revision (new vs edit), flags (prohibited keywords, low image quality, price outlier), age.
**Review:** full product preview as the buyer sees it, image and document previews, diff view for edits.
Actions: **Approve** · **Reject** (reason) · **Request changes** (field-level comments) · Reassign category · Mark as featured.
Moderation reasons: Prohibited item, Misleading claims, Insufficient images, Wrong category, Missing specs, Price unrealistic, Duplicate, IP concern.
Status history per product.

## 7. Category & taxonomy `/admin/categories`
Tree view (drag to reorder, expand/collapse) + detail panel.
Fields: name, slug, parent, icon/image, description, **attributes** (name, type: text/number/select/multi-select/unit, options, required, filterable, shown on card), HS code hint, visibility (Visible / Hidden), status (Active / Archived), product count (read-only).
Actions: Add category, Add sub-category, Edit, Reorder, Merge (moves products), Archive (blocked if it still has live products unless they are moved).

## 8. Inquiry, RFQ & quotation monitoring
Three list views (`/admin/inquiries`, `/admin/rfqs`, `/admin/quotations`) with search and filters (status, category, country, age, flagged).
Detail: full message history (read-only), parties, linked records.
Actions: **Escalate case** · **Assign staff member** · Internal notes · Flag (spam / off-platform payment attempt / abusive) · Close RFQ (policy violation, with reason).
Monitoring signals: unanswered inquiries > 48h, RFQs with 0 quotes after 72h, suspicious contact-sharing.

## 9. Order operations `/admin/orders`
All orders, filterable by any status, supplier, buyer, country, value, flags.
**Detail:** lifecycle tracker, parties, items, shipment status, payment clearance status, documents, activity timeline, linked tickets/disputes.
**Manual intervention controls** (Operations role, reason required, audit-logged): force status change, extend deadline, reassign shipment, put on hold, cancel order, unlock documents.
Escalation & issue flags: Late acceptance, Production delay, Shipment delayed, Document missing, Payment exception.

## 10. Shipment monitoring `/admin/shipments`
Tabs: All · In transit · **Delayed** · **Missing tracking** · Delivered · Awaiting confirmation.
Detail: carrier & tracking info, status history, supplier communication, buyer communication, delivery confirmation, payment clearance tracking.
Actions: Nudge supplier, Nudge buyer to confirm, Add ops note, Mark delivered (with evidence, Ops only).

## 11. Finance & settlement operations `/admin/finance`
Permission-controlled (Finance + Super Admin; others see a 403 or masked amounts).
- Payment status dashboard: awaiting payment, received, pending clearance, cleared, settled, exceptions.
- Pending clearance queue: order, supplier, amount, delivered date, auto-clear date → **Clear payment** (confirm) / Hold (reason).
- Settlement records: create settlement batch, mark paid (with bank reference), failed → retry.
- Invoice records (buyer and supplier invoices).
- Order-level financial detail: amount, fees (platform fee %), FX rate used, net to supplier.
- **Exceptions & failed settlements** queue.
- **Export reports** (CSV/XLSX): settlements, clearances, invoices by date range.

## 12. Dispute resolution `/admin/disputes`
Queue: ID, order, buyer, supplier, issue category, amount at stake, status, owner, age, SLA.
Issue categories: Not received · Quality not as described · Short shipment · Damaged · Late delivery · Wrong item · Documentation issue · Payment issue.
**Detail:** order context, buyer & supplier info, **evidence & attachments** (from both sides), communication history (3-way thread: buyer, supplier, Tenzen), internal notes, timeline.
Statuses: **Open → Investigating → Waiting for Information → Resolved → Closed**.
Actions: Assign owner, Request info (from buyer/supplier, sets Waiting), Escalate (to senior), **Record resolution decision** (Full refund / Partial refund / Replacement / Rejected claim / Mutual agreement) + resolution notes + financial adjustment (links to finance) → Resolved → Closed after 7 days with no appeal.

## 13. Audit logs `/admin/audit`
Table: timestamp, user (actor + role), action, entity type, entity ID, previous value, new value, IP, device/user agent (placeholder).
Search + filters: actor, action, entity, date range. Expand a row → JSON diff.
Entity activity timeline: open any entity → all events. Export CSV. Logs are append-only and immutable.

## 14. Admin settings `/admin/settings`
| Section | Contents |
|---|---|
| Roles & permissions | Role list, permission matrix editor (see 12), custom roles |
| Staff accounts | Invite, assign role, deactivate, enforce 2FA |
| Notifications | Templates (email/in-app) per event, sender identity |
| Marketplace | Currencies, default currency, supported countries, featured slots, platform fee % |
| Orders | Auto-cancel unaccepted orders after N days, delivery confirmation window, auto-clear after N days |
| Verification | Required documents per level, expiry warning days, grace period |
| Categories | Defaults, attribute library |
| System | Maintenance mode banner, file size limits, rate limits |
| Security | Password policy, session timeout, IP allowlist for admin, 2FA enforcement |
