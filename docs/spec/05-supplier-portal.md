# 05 — Supplier / Merchant Portal

Authenticated enterprise layout: charcoal sidebar, top bar, content max 1440. Format: **Purpose · Content · Actions · States**.

---

## 1. Supplier registration `/auth/sign-up?type=supplier` → `/onboarding/supplier`
Stepper (progress saved per step):
1. **Account**: email, password, name, mobile (+880), Google option, email verification.
2. **Company type**: Manufacturer / Trading company / Manufacturer + Exporter / Buying house.
3. **Company info**: legal name, brand name, established year, employees range, website, address (division, district, area, postcode).
4. **Contact person**: name, designation, phone, WhatsApp (optional), email.
5. **Products & markets**: main categories (≤ 5), main products (tags), export markets, annual export value range.
6. **Verification onboarding**: explains levels + document list; upload now or later.
7. **Documents** (optional now): Trade License, ERC, TIN/BIN, IRC (optional), certifications.
8. **Terms**: Supplier agreement, prohibited items policy, data processing consent.
→ **Registration success**: "Welcome, Rupsha Jute Mills. Next: complete verification to get the Verified badge and appear in search." CTA **Go to verification center**.

Validation examples: trade license number format, file types PDF/JPG/PNG ≤ 10MB, duplicate company name warning.

## 2. Supplier dashboard `/supplier`
- Verification status banner (if not verified): progress %, missing items, **Complete verification**.
- KPIs: Products (approved / total) · Pending approvals · New inquiries · Open RFQs matching you · Submitted quotations · Active orders · Shipments needing update · Pending clearance (amount).
- **To-do list** (prioritized): reply to inquiries > 12h, orders awaiting acceptance, shipments missing tracking, rejected products to fix, expiring documents.
- Revenue/settlement summary (last 6 months, cleared vs pending chart).
- Recent activity · Notifications · Quick actions: Add product, Browse RFQs, Create quotation, Update shipment.

## 3. Company profile `/supplier/company`
Sections (anchor nav on the left, form on the right):
Company overview (about, logo, cover) · Legal business info (legal name, registration no., company type) · Trade license (number, issuing authority e.g. Dhaka North City Corporation, expiry) · Export license / ERC (number, expiry) · Factory info (address, area sq ft, lines, machinery) · Production capacity (per month, unit) · Employee count · Established date · Certifications (repeater: name, issuer, number, expiry, file) · Export markets · Business type · Company photos (factory, office, production; ≤ 30) · Catalog & brochure uploads.
Actions: **Preview public profile** · Save draft · **Submit for review** (legal fields lock while under review; changes after approval trigger re-review of the affected fields only).

## 4. Verification center `/supplier/verification`
- Level progress: Unverified → Verified → Verified Exporter → Audited Factory.
- **Checklist** with per-item status:

| Document | Required for | Status values |
|---|---|---|
| Trade License | Verified | Not uploaded · Pending review · Approved · Rejected · Info requested · Expired |
| TIN / BIN certificate | Verified | same |
| Company ownership (MoA / partnership deed / NID of owner) | Verified | same |
| Factory / warehouse evidence (photos, rental deed, utility bill) | Verified | same |
| Export Registration Certificate (ERC) | Verified Exporter | same |
| Certifications (BSCI, OEKO-TEX, ISO…) | Optional, shown on profile | same |
| Third-party audit report | Audited Factory | same |

- Each row: file, uploaded date, expiry, status badge, admin comment, actions (View, Replace, **Resubmit**).
- **Expired / expiring** warning (30-day lead): banner + email.
- **Resubmit flow:** shows the admin rejection reason → upload new file → note → Resubmit → status returns to Pending review.
- Verification timeline (submitted, assigned, info requested, approved…) with admin comments.

## 5. Product management `/supplier/products`
Tabs with counts: All · Draft · Pending review · Approved (live) · Rejected · Archived.
Table: thumb, name, SKU, category, price range, MOQ, status, views/inquiries (30d), updated, actions (Edit, Duplicate, Preview, Archive/Unarchive, Delete for drafts only, View history).
Bulk: archive, submit for review. Search + filters (category, status, certification).
Product approval history drawer: submitted → reviewed by → decision → reason.
Rejected rows show the reason inline + a **Fix and resubmit** CTA.

## 6. Add / edit product `/supplier/products/new`
Stepper (4) + live preview card on the right:
1. **Basic info**: name, category → sub-category, description (rich text), keywords/tags, HS code (optional).
2. **Media**: images (≥ 3, ≤ 10, first is cover, drag reorder, 1:1 or 4:3, min 800px), video (≤ 100MB) or URL, documents (spec sheet, test report).
3. **Specifications**: category-driven attribute fields (e.g. Jute bag: material, GSM, size, handle type, print, lamination) + custom rows; materials; certifications (pick from company certifications).
4. **Pricing, supply & shipping**: currency (USD/BDT), price type (fixed / range / tiered table), MOQ + unit, available quantity, production capacity / month, lead time (days, by quantity tier), packaging details, export markets, port of loading, incoterms offered, sample policy.
Actions: **Save draft** · **Submit for approval**. Product status shown at the top.
Validation: required fields per step, price min ≤ max, tiers ascending, at least 3 images; error summary at the top with anchor links.
Editing an approved product → creates a revision; the live version stays until the revision is approved.

## 7. Supplier inquiries `/supplier/inquiries`
Same split layout as the buyer side. The right panel shows **buyer information** (company, country, business type, member since, verified email/phone, past orders with you), product context, quantity & requirements.
Actions: Reply · **Send quotation** (opens the quotation form prefilled) · Convert to order (creates an order draft for the buyer to confirm) · Close inquiry · **Internal notes** (yellow, visible only to the supplier team) · Assign to team member.
Response-time indicator: "Received 9h ago, reply within 24h to keep your 96% response rate".

## 8. RFQ marketplace `/supplier/rfqs`
Feed of open RFQs matching the supplier's categories (toggle: Matching / All).
Filters: category, destination country, quantity range, deadline, buyer country, certifications required, posted date.
**RFQ card:** product, category, quantity, destination flag, target price (if shown), deadline countdown, buyer type + country, buyer verified, quotes submitted count ("7 quotes so far").
**RFQ detail:** full requirements, attachments, shipping and payment preferences, buyer summary (no direct contact before a quote) → **Submit quotation** (orange) · Save RFQ · Not interested.
Response status per RFQ: Not responded · Draft quote · Quoted · Shortlisted · Revision requested · Accepted · Not selected.
State: unverified suppliers can view RFQs but must be **Verified** to quote (locked CTA + reason).

## 9. Quotation management `/supplier/quotations`
Tabs: Draft · Submitted · Revision requested · Accepted · Rejected · Expired · Withdrawn.
**Create quotation form:** linked RFQ/inquiry, buyer, product (pick from catalog or custom), quantity + unit, unit price, **total price (auto)**, MOQ, lead time, shipping terms (incoterm + port), payment terms, validity date, sample cost/time, attachments (PI draft, spec sheet), notes to buyer.
Actions: Save draft · **Submit quotation** · Withdraw (only Submitted, with reason) · Revise (on Revision requested → creates version v2 with a diff shown to the buyer).
Version history per quotation.

## 10. Order management `/supplier/orders`
Filters: status, buyer, country, date, payment status.
**Detail:** buyer info, items & pricing, lifecycle progress, timeline, documents, messages, payment clearance status.
Role actions by status:
| Status | Supplier actions |
|---|---|
| Pending Supplier Acceptance | **Accept order** · Reject (reason required) · Request changes |
| Accepted | Start processing · Upload PI |
| Processing | Update progress note · Upload documents · **Mark ready for shipment** |
| Ready for Shipment | Create shipment (method, carrier, pickup date) |
| Shipped / In Transit | **Add tracking** · Update shipment status · Report delay |
| Delivered | Await buyer confirmation (Remind buyer after 3 days) |
| Payment Cleared / Completed | View settlement |
Always available: Messages, Report issue (→ dispute), Download documents.

## 11. Shipping dashboard `/supplier/shipments`
Tabs: To prepare · Ready · Shipped · In transit · Delayed · Delivered.
Table: shipment ID, order, buyer, destination, method, carrier, tracking no. (or "Missing" warning), pickup date, dispatch date, ETA, status, clearance status.
**Detail:** all fields above, shipping documents (B/L, AWB, packing list, CO, invoice), status update form (status, date, location, note), delay reason (Port congestion / Vessel delay / Customs / Weather / Production delay / Other) + new ETA, delivery confirmation status, payment clearance status.
Primary actions: **Mark ready for shipment**, **Mark shipped**, **Add tracking number**.

## 12. Finance & settlement `/supplier/finance`
- Summary tiles: Pending clearance · Cleared (30d) · Settled (YTD) · Exceptions.
- Order payment table: order, buyer, amount, payment status, clearance status, expected clearance date.
- Settlement history: settlement ID, period, orders, gross, fees, net, payout date, status (Scheduled / Paid / Failed).
- Invoice list with download (PDF).
- Settlement detail: orders included, fee breakdown, bank (masked: `•••• 4417`), reference.
- **Status explainer** panel: what "Pending clearance" means, typical timelines.
- Empty: "No payments yet. They appear once your first order is delivered." Unavailable: finance restricted for this team member's role.

## 13. Notifications & settings
**Notification center:** filter by type: Verification · Products · Inquiries · RFQs · Orders · Shipments · Payments; mark all read; each item deep-links.
**Preferences:** matrix event × (In-app / Email / SMS-WhatsApp later).
**Profile & security:** personal info, password, 2FA, sessions.
**Team & permissions** (if enabled): invite by email, roles: Owner, Manager, Sales, Logistics, Finance, Viewer (see 12).
