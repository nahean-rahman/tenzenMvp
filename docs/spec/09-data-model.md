# 09 — Data Model

Relational (PostgreSQL recommended). All tables have `id (uuid)`, `public_id` (prefixed, human-readable), `created_at`, `updated_at`; soft-delete via `deleted_at` where noted. Money is `amount_minor bigint` + `currency char(3)`.

## Entity map
```
User ─┬─ BuyerCompany ─┬─ Inquiry ─── Message
      │                ├─ RFQ ─────── Quotation ── Order ─┬─ OrderItem
      │                └─ SavedItem                       ├─ Shipment ── ShipmentEvent
      └─ SupplierCompany ─┬─ Product ── ProductRevision    ├─ Payment ── Settlement
                          ├─ VerificationCase ── Document  ├─ Dispute ── Evidence
                          └─ TeamMember                    └─ Document
Category (tree) ── CategoryAttribute
Ticket ── TicketMessage    AuditLog    Notification    StaffRole ── Permission
```

## Identity & companies
**User**: email (unique), password_hash, name, phone, avatar_url, email_verified_at, status (`pending_email|active|suspended|deactivated`), last_login_at, locale, currency, timezone, two_factor_enabled.

**BuyerCompany** `BUY-`: name, business_type (`importer|brand|retailer|wholesaler|sourcing_agent|distributor`), industry, website, country, region, city, address, size, contact_user_id, annual_volume_range, sourcing_categories[].

**SupplierCompany** `SUP-`: legal_name, brand_name, slug, company_type (`manufacturer|trader|manufacturer_exporter|buying_house`), established_year, employee_range, website, division, district, address, factory_area_sqft, monthly_capacity + unit, main_categories[], export_markets[], annual_export_range, about, logo_url, cover_url, photos[], verification_level (`unverified|verified|verified_exporter|audited`), status (`pending|active|suspended`), response_rate, avg_response_hours, on_time_rate, contact_visibility (`public|buyers_only|hidden`).

**Membership**: user_id, company_id, company_kind (`buyer|supplier`), role (`owner|manager|sales|logistics|finance|viewer`).

**StaffUser / StaffRole / Permission**: role (`super_admin|verification|moderator|operations|finance|disputes|support`), permissions[] (see 12).

## Catalog
**Category**: name, slug, parent_id, position, icon, visibility, status, hs_hint.
**CategoryAttribute**: category_id, name, key, type (`text|number|select|multiselect|unit`), options[], unit, required, filterable, show_on_card.
**Product** `PRD-`: supplier_id, category_id, name, slug, description, images[] (url, position, alt), video_url, attributes (jsonb), materials, price_type (`fixed|range|tiered`), price_min, price_max, price_tiers (jsonb: [{min_qty, unit_price}]), currency, moq, unit, available_qty, monthly_capacity, lead_time_days, lead_time_tiers, packaging, certifications[], export_markets[], port_of_loading, incoterms[], sample_policy, status (`draft|pending_review|approved|rejected|changes_requested|archived`), featured, views, published_at.
**ProductRevision**: product_id, snapshot (jsonb), status, submitted_at, reviewed_by, reviewed_at, reason_code, comments (jsonb by field).

## Trade
**Inquiry** `INQ-`: buyer_company_id, supplier_id, product_id, quantity, unit, status (`sent|awaiting_supplier|replied|quoted|closed|converted_rfq|converted_order`), assigned_to, last_message_at.
**Message**: thread_type (`inquiry|order|dispute|ticket`), thread_id, sender_user_id, body, attachments[], is_internal, read_at.
**RFQ** `RFQ-`: buyer_company_id, title, category_id, description, attachments[], quantity, unit, target_price, currency, frequency, destination_country, destination_port, incoterm, shipping_method, required_by, packaging, payment_preference, certifications_required[], visibility (`all_verified|exporters_only|invited`), invited_supplier_ids[], deadline, status (`draft|published|quotes_received|shortlisted|awarded|closed|expired|cancelled|removed`), awarded_quotation_id.
**Quotation** `QT-`: supplier_id, buyer_company_id, rfq_id?, inquiry_id?, product_id?, version, items (jsonb), quantity, unit_price, total, currency, moq, lead_time_days, incoterm, port, payment_terms, valid_until, sample_terms, attachments[], notes, status (`draft|submitted|revision_requested|revised|accepted|rejected|not_selected|expired|withdrawn`), parent_quotation_id.

## Orders, shipping, money
**Order** `ORD-`: buyer_company_id, supplier_id, quotation_id, status (10 lifecycle values + `cancelled|rejected|on_hold`), subtotal, shipping_cost, total, currency, fx_rate_to_usd, incoterm, payment_terms, ship_to_address (jsonb), has_open_dispute, status_changed_at, accepted_at, delivered_at, completed_at, cancel_reason.
**OrderItem**: order_id, product_id, name, specs (jsonb), quantity, unit, unit_price, line_total.
**Shipment** `SHP-`: order_id, method (`sea_fcl|sea_lcl|air|courier|road`), carrier, tracking_number, container_no, origin, destination, pickup_date, dispatch_date, eta, status, delay_reason, delivered_at, delivery_condition (`good|damaged|short`).
**ShipmentEvent**: shipment_id, status, location, occurred_at, note, source (`supplier|admin|carrier`).
**Payment**: order_id, amount, currency, method_note, status (`awaiting|received|pending_clearance|cleared|settled|on_hold|refunded|partially_refunded`), received_at, clearance_eligible_at, cleared_at, cleared_by.
**Settlement** `STL-`: supplier_id, period_start, period_end, gross, fees, net, currency, payout_reference, bank_last4, status (`scheduled|processing|paid|failed`), paid_at.
**Invoice** `INV-`: order_id, type (`proforma|commercial|platform_fee`), number, amount, pdf_url, issued_at.

## Trust & ops
**VerificationCase**: supplier_id, level_requested, status (`not_started|submitted|in_review|info_requested|resubmitted|approved|rejected|escalated`), assigned_to, submitted_at, decided_at, notes.
**Document**: owner_type, owner_id, kind (`trade_license|tin_bin|ownership|factory_evidence|erc|irc|certification|audit_report|pi|ci|packing_list|bl|awb|coo|inspection|other`), file_url, file_name, size, number, issuer, issued_at, expires_at, status, reviewer_id, reject_reason_code, comment, visibility (`private|buyers|public`).
**Dispute** `DSP-`: order_id, opened_by, category, description, amount_claimed, status (`open|investigating|waiting_info|resolved|closed`), owner_id, decision, resolution_notes, refund_amount.
**Evidence**: dispute_id, uploaded_by, file_url, note.
**Ticket** `TKT-`: requester_user_id, company_id, channel, category, priority (`low|medium|high|urgent`), status (`open|assigned|pending|resolved|closed`), assignee_id, subject, related_type, related_id, first_response_due, resolution_due, first_responded_at, resolved_at, resolution_type, resolution_summary, sla_paused_ms.
**Notification**: user_id, type, title, body, link, read_at, channel.
**SavedItem**: user_id, item_type (`product|supplier|rfq`), item_id.
**RecentView**: user_id, product_id, viewed_at.
**AuditLog**: actor_id, actor_role, action, entity_type, entity_id, before (jsonb), after (jsonb), ip, user_agent, created_at. Append-only.

## Key indexes
Product (category_id, status), Product full-text (name, description, attributes), Supplier (verification_level, status, district), RFQ (status, category_id, deadline), Order (buyer_company_id, supplier_id, status), Shipment (status, eta), Ticket (status, priority, assignee_id, resolution_due), AuditLog (entity_type, entity_id, created_at).

## Search
Use Meilisearch/Typesense/OpenSearch for products and suppliers: typo tolerance, facets matching the 04 filters, synonym lists (e.g. "hessian" = "jute", "tee" = "t-shirt").
