# 04 — Public Marketplace & Buyer Experience

Format per screen: **Purpose · Layout · Content · Actions · States · Mobile**. Shared states are defined in 10; only screen-specific ones are listed here.

---

## 1. Homepage `/`
**Purpose:** Get a buyer searching, or posting an RFQ, within 10 seconds. Build trust in Bangladeshi supply.

**Layout (top → bottom)**
1. **Hero**: headline "Source directly from verified Bangladeshi manufacturers", sub-line, large search (type toggle: Products / Suppliers; placeholder "Search jute bags, denim, leather wallets, HS code or spec…"), popular searches chips, trust line (`3,200+ verified suppliers · 48,000+ products · Buyers in 60+ countries`).
2. **Main categories**: 12-tile grid (icon/photo + name + product count).
3. **Featured products**: carousel/grid of 8 product cards.
4. **Verified suppliers**: 6 supplier cards (logo, name, city, type label, years, response rate, main categories).
5. **Popular sourcing destinations**: Bangladesh hubs: Dhaka, Gazipur, Narayanganj, Chattogram, Khulna, Savar EPZ (photo tiles → filtered search).
6. **Recommended categories**: personalized when signed in, otherwise trending.
7. **How Tenzen works**: 4 steps: Search → Inquire or post RFQ → Compare quotes → Order & track.
8. **Buyer trust & verification**: verification levels explained, document checks, dispute resolution, payment clearance on delivery.
9. **RFQ CTA band** (charcoal): "Tell us what you need. Get quotes in 24h" + inline mini-form (product, quantity, destination) → `/rfq/new` prefilled.
10. **Supplier CTA**: "Are you a Bangladeshi manufacturer?" → `/sell`.
11. **Trust statements / testimonials**: 3 buyer quotes (company, country).
12. **Footer**.

**States:** signed-in variant (welcome strip + recent RFQ status), category load skeleton.
**Mobile:** hero stacks, search full-width, categories as a 2-col grid then "View all", carousels swipeable.

---

## 2. Product discovery `/search`, `/c/:category`
**Layout:** breadcrumb + title + result count · toolbar (sort, grid/list toggle, active filter chips, "Clear all") · left filter panel (280px) · results grid (4-col desktop / 3 tablet / 2 mobile) or list view · pagination · recently viewed strip.

**Filters**
| Filter | Control |
|---|---|
| Category / sub-category | Tree with counts |
| Verified supplier | Checkbox group: Verified, Verified Exporter, Audited Factory |
| Supplier type | Manufacturer / Trader / Exporter |
| Supplier location | Division → district multi-select (Dhaka, Chattogram, Gazipur…) |
| Supplier country | Default Bangladesh, extensible |
| MOQ | Ranges + exact input |
| Price range | Slider + min/max (currency-aware) |
| Availability | In stock / Made to order |
| Export markets | USA, EU, UK, Canada, Japan, Australia, Middle East |
| Certifications | OEKO-TEX, GOTS, BSCI, WRAP, ISO 9001, HACCP, FSC |
| Lead time | ≤15d, ≤30d, ≤60d |

**Sort:** Relevance, Newest, Price low→high, Price high→low, MOQ low→high, Supplier response rate.

**Product card:** image (4:3), verified badge overlay, save heart, category overline, title (2 lines), price range + unit, MOQ, supplier name + location + years, response time, actions: **Contact supplier** (orange) + quick-view icon.
**List row:** adds key specs, certifications chips and an export markets line.

**States:** empty results ("No products match 'bamboo sofa' with these filters" → suggestions, Clear filters, **Post an RFQ** CTA), filter loading (results dim + skeleton cards), zero-category.
**Mobile:** filters in a bottom sheet behind a "Filters (3)" button with a sticky Apply; sort as a sheet; 2-col cards.

---

## 3. Product details `/p/:slug-:id`
**Layout:** breadcrumb · two-column (gallery 7 / buy box 5) · tabs below · right context rail on desktop.

**Gallery:** main image, thumbnails, zoom, video tile, swipe on mobile, image count.
**Buy box:** verification badge + "Featured" if any, SKU, title, rating/trust line ("1.2k orders on Tenzen"), price range + **tiered pricing table** (qty → unit price), MOQ, available quantity, lead time, packaging summary, sample availability, payment terms, shipping terms (incoterms, port of loading: Chattogram), certifications chips, export markets.
Actions: **Request quotation** (orange primary), **Send inquiry** (outline), Save (heart), Share, Contact supplier.

**Tabs:** Description · Specifications (key/value table: material, GSM, size, color, finish, HS code) · Packaging & Shipping · Documents (spec sheet, test reports, certificates with download) · Reviews/trust (if available).
**Supplier card (rail):** logo, name, type, location, years, verification level, response rate, response time, on-time delivery, main markets → View profile, Send inquiry.
**Below:** Related products · Similar suppliers · FAQ.

**Inquiry modal:** product summary, quantity + unit, message (prefilled template), attachments, "Share my business card" toggle → **Send inquiry** → success: "Inquiry INQ-30412 sent to Rupsha Jute Mills. Typical reply: 6 hours." → link to the thread.

**States:** product unavailable/archived, supplier suspended (hide actions, show notice), guest clicks an action → auth modal that returns to the action afterward.
**Mobile:** **sticky action bar** at the bottom: [♡] [Send inquiry] [Request quote]. Tabs become accordions.

---

## 4. Supplier discovery `/suppliers`
Filters: verification level, supplier type, location, categories, export markets, years in business (1–3, 3–5, 5–10, 10+), response rate (≥90%), certifications, employee count.
Sort: Best match, Response rate, Years in business, Newest verified.
**Supplier card:** logo + cover strip, name, type label (Manufacturer / Trader / Exporter), verification badge, city, years, employees, main categories, export markets flags, response rate + time, 3 product thumbnails, **Contact** (orange), View profile.
Mobile: single-column cards, filter sheet.

## 5. Supplier public profile `/s/:slug-:id`
**Header:** cover photo, logo, name, verification badge, type, location, years, rating; actions: **Send inquiry** (orange), Request quotation, Save supplier, Share.
**Tabs:** Overview · Products (catalog with filters) · Factory & Capabilities · Certifications · Documents · Photos.
- Overview: about, key facts (established, employees, factory area, annual export value range, main markets, main products), trust panel (verification timeline summary, response rate, response time, on-time delivery).
- Factory: production lines, monthly capacity, machinery, QC process, lead times.
- Certifications: list with issuer, expiry and status (Valid / Expiring / Renewing).
- Documents: catalog/brochure downloads (public), company documents (badge only, not files).
- Contact info: shown only to signed-in buyers if the supplier permits; otherwise "Contact via Tenzen".
States: unverified supplier (grey notice), suspended (public profile hidden → 404 with search).

---

## 6. Buyer registration & authentication
| Screen | Content |
|---|---|
| Sign up | Account type cards (Buyer / Supplier), email, password (strength meter), name, country, **Continue with Google**, terms checkbox |
| Email verification | "Check your inbox" + resend (60s cooldown) + change email; verified success |
| Sign in | Email, password, remember me, Google, forgot link; errors: wrong credentials (generic), locked after 5 tries, unverified email (resend) |
| Forgot / Reset | Email → "If an account exists, we've sent a link"; reset with new password + confirm; expired link state |
| Buyer company setup (stepper) | 1 Company (name, business type: Importer / Brand / Retailer / Wholesaler / Sourcing agent / Distributor, industry, website, size) → 2 Location (country, region/state, city, address) → 3 Contact (contact person, job title, phone with country code, email) → 4 Sourcing interests (categories, annual volume, target markets) |
| Dashboard onboarding | Checklist card: Complete profile · Send first inquiry · Post first RFQ · Save 3 suppliers (dismissable) |

---

## 7. Buyer dashboard `/buyer`
- Header: "Welcome back, Emma" + actions **Post RFQ** (orange), Find suppliers.
- KPI tiles: Active inquiries · Open RFQs · Quotations received (new) · Active orders · Shipments in transit.
- **Needs your attention** list: quotations awaiting decision, deliveries to confirm, revision responses, expiring quotes.
- Active orders with mini progress (lifecycle stepper) and shipment ETA.
- Recent RFQs (status, quote count) · Recent inquiries (unread).
- Saved products · Saved suppliers · Recently viewed.
- Recent activity feed · Quick actions: Post RFQ, Browse categories, Contact support.
- Empty (new buyer): onboarding checklist + category suggestions.

## 8. Buyer inquiries `/buyer/inquiries`
**List:** tabs All / Unread / Awaiting supplier / Replied / Closed; search; columns: ID, product (thumb), supplier, last message, status, updated.
**Detail (split view):** left list, center thread, right context panel (product, supplier, quantity & requirements, attachments).
Thread: messages with sender, time and read state, attachment chips, a **quotation card** if one is sent inline (→ Accept / Request changes).
Composer: text, attach (PDF/JPG/XLSX ≤ 20MB), quick replies.
Actions: **Request quotation** · **Convert to RFQ** (prefills an RFQ from the inquiry) · Close inquiry (confirm) · Report.
Statuses: `Sent · Awaiting Supplier · Replied · Quoted · Closed`.
Empty: "No inquiries yet. Find a product and ask the supplier directly." Error: failed send → retry inline.

## 9. Buyer RFQ workflow
**Create `/buyer/rfqs/new`: 4-step stepper + live summary rail**
1. **Product**: product name, category, description/specifications (rich text), attachments (spec sheets, tech packs, reference images), sample required?
2. **Quantity & price**: quantity + unit, target unit price + currency, order frequency (one-time/recurring).
3. **Delivery & shipping**: destination country + port/city, incoterm preference, required delivery date, shipping method (Sea/Air/Courier), packaging requirements.
4. **Payment & visibility**: payment preference (T/T, L/C at sight, D/P, 30/70 T/T), quote deadline, supplier visibility (All verified / Verified Exporters only / Invite specific suppliers), certifications required.
→ **Preview** (read-only, edit links per section) → **Submit RFQ** → confirmation ("RFQ-8821 is live. We've notified 46 matching suppliers.") → RFQ detail.
Save as draft is available at every step; unsaved changes warning on leave.

**RFQ list:** tabs Draft / Open / Quoting / Awarded / Closed / Expired; columns: ID, product, qty, destination, deadline, quotes count, status.
**RFQ detail:** summary, **status timeline** (Draft → Published → Quotes received → Shortlisted → Awarded → Order created / Closed / Expired), **Supplier responses** table (supplier, verification, unit price, total, MOQ, lead time, validity, status) with row actions: View, Shortlist, Request revision, Reject, Accept. **Compare selected (2–4)** button. Edit/extend deadline, Close RFQ.

## 10. Quotation comparison `/buyer/rfqs/:id/compare`
Side-by-side columns (2–4 quotes), sticky header with supplier + verification.
Rows: Unit price · Total price · MOQ · Lead time · Shipping terms (incoterm, port) · Payment terms · Validity date · Certifications · Supplier response rate / years / on-time rate · Samples · Notes · Attachments.
Best value per row highlighted (blue tint + "Lowest"/"Fastest" label; never orange).
Per column: **Accept quotation** (orange) · Request changes (opens a revision modal: fields to change + note) · Reject (reason select + note).
Accept → confirmation modal (summary, "This creates order draft ORD-24018 and notifies the supplier") → order created in **Pending Supplier Acceptance**.
Mobile: one quote per swipeable card with a pinned comparison of key rows; or a 2-quote compare with horizontal scroll inside the table only.

## 11. Buyer orders `/buyer/orders`
**List:** filters by status, supplier, date; columns: ID, items, supplier, total, order status, payment status, shipment ETA.
**Detail:**
- Header: ID, status badge, created date, actions by status (see 08).
- **Lifecycle progress** (10 steps, compact) + **order timeline** (events with actor).
- Summary: buyer & supplier cards, product items table (item, spec, qty, unit price, line total), subtotal, shipping, total, currency, incoterm.
- Shipping details: method, ports, ETD/ETA, link to tracking.
- Payment: terms, payment status, clearance status.
- Documents: Proforma Invoice, Commercial Invoice, Packing List, Bill of Lading / AWB, Certificate of Origin, inspection report (download all as zip).
- Messages tab (order-scoped thread).
- Actions: **Confirm delivery** (when Delivered) · Report a problem (→ dispute) · Cancel order (only Draft / Pending Supplier Acceptance; reason required) · Download invoice.

## 12. Shipment tracking `/buyer/shipments/:id`
Overview card: method (Sea FCL/LCL, Air, Courier), carrier, tracking number (copy + carrier link), status, origin (Chattogram Port, BD) → destination (Port of Rotterdam, NL), ETD, ETA, container/AWB no.
Map-style route visual (static) + **tracking timeline** (Booked, Picked up, At origin port, Departed, In transit, Arrived destination, Customs cleared, Out for delivery, Delivered).
Shipment documents · supplier updates feed · **Confirm delivery** (with optional photo + condition: Good / Damaged / Short) → payment clearance begins.
**States:** Delayed (warning banner, reason, new ETA), Missing tracking ("Supplier hasn't added tracking yet" + Remind supplier), Exception (customs hold).

## 13. Buyer profile & settings `/buyer/settings`
Tabs: Personal profile · Company profile · Addresses (ship-to, bill-to, default) · Contact info · Password & security (change password, 2FA optional, active sessions) · Notifications (matrix: event × email/in-app) · Language & region (language, currency, time zone, units) · Saved products · Saved suppliers · Recently viewed · Sign out.
Unsaved changes bar at the bottom: "You have unsaved changes · Discard · **Save changes**".
