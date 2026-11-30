-- V1 database rules that Prisma cannot express: CHECK constraints, partial unique indexes,
-- the append-only audit trigger and the starting values of the public-ID counters.
-- Statuses are PostgreSQL enums (the enum type is the CHECK); everything else is below.

-- ---------------------------------------------------------------------------------------------
-- Public ID format: PREFIX-<digits>, matching the prefix the column is generated with.
-- ---------------------------------------------------------------------------------------------
ALTER TABLE "buyer_companies"      ADD CONSTRAINT "buyer_companies_public_id_fmt"      CHECK ("public_id" ~ '^BUY-[0-9]{4,}$');
ALTER TABLE "supplier_companies"   ADD CONSTRAINT "supplier_companies_public_id_fmt"   CHECK ("public_id" ~ '^SUP-[0-9]{4,}$');
ALTER TABLE "products"             ADD CONSTRAINT "products_public_id_fmt"             CHECK ("public_id" ~ '^PRD-[0-9]{4,}$');
ALTER TABLE "inquiries"            ADD CONSTRAINT "inquiries_public_id_fmt"            CHECK ("public_id" ~ '^INQ-[0-9]{4,}$');
ALTER TABLE "rfqs"                 ADD CONSTRAINT "rfqs_public_id_fmt"                 CHECK ("public_id" ~ '^RFQ-[0-9]{4,}$');
ALTER TABLE "quotations"           ADD CONSTRAINT "quotations_public_id_fmt"           CHECK ("public_id" ~ '^QT-[0-9]{4,}$');
ALTER TABLE "orders"               ADD CONSTRAINT "orders_public_id_fmt"               CHECK ("public_id" ~ '^ORD-[0-9]{4,}$');
ALTER TABLE "shipments"            ADD CONSTRAINT "shipments_public_id_fmt"            CHECK ("public_id" ~ '^SHP-[0-9]{4,}$');
ALTER TABLE "settlements"          ADD CONSTRAINT "settlements_public_id_fmt"          CHECK ("public_id" ~ '^STL-[0-9]{4,}$');
ALTER TABLE "invoices"             ADD CONSTRAINT "invoices_public_id_fmt"             CHECK ("public_id" ~ '^INV-[0-9]{4,}$');
ALTER TABLE "verification_cases"   ADD CONSTRAINT "verification_cases_public_id_fmt"   CHECK ("public_id" ~ '^VC-[0-9]{3,}$');
ALTER TABLE "disputes"             ADD CONSTRAINT "disputes_public_id_fmt"             CHECK ("public_id" ~ '^DSP-[0-9]{4,}$');
ALTER TABLE "tickets"              ADD CONSTRAINT "tickets_public_id_fmt"              CHECK ("public_id" ~ '^TKT-[0-9]{4,}$');
ALTER TABLE "kb_articles"          ADD CONSTRAINT "kb_articles_public_id_fmt"          CHECK ("public_id" ~ '^KB-[0-9]{4,}$');
ALTER TABLE "flag_rules"           ADD CONSTRAINT "flag_rules_public_id_fmt"           CHECK ("public_id" ~ '^FR-[0-9]{4,}$');

-- ---------------------------------------------------------------------------------------------
-- Currency: ISO-4217 shape on every money-bearing table (USD default, BDT supported).
-- ---------------------------------------------------------------------------------------------
ALTER TABLE "users"        ADD CONSTRAINT "users_currency_fmt"        CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "products"     ADD CONSTRAINT "products_currency_fmt"     CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "rfqs"         ADD CONSTRAINT "rfqs_currency_fmt"         CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "quotations"   ADD CONSTRAINT "quotations_currency_fmt"   CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "orders"       ADD CONSTRAINT "orders_currency_fmt"       CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "payments"     ADD CONSTRAINT "payments_currency_fmt"     CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "settlements"  ADD CONSTRAINT "settlements_currency_fmt"  CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "invoices"     ADD CONSTRAINT "invoices_currency_fmt"     CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "disputes"     ADD CONSTRAINT "disputes_currency_fmt"     CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "fx_rates"     ADD CONSTRAINT "fx_rates_currencies_fmt"   CHECK ("base" ~ '^[A-Z]{3}$' AND "quote" ~ '^[A-Z]{3}$' AND "base" <> "quote");
ALTER TABLE "fx_rates"     ADD CONSTRAINT "fx_rates_rate_positive"    CHECK ("rate" > 0);

-- ---------------------------------------------------------------------------------------------
-- Money and quantities.
-- ---------------------------------------------------------------------------------------------
ALTER TABLE "products" ADD CONSTRAINT "products_money_ck" CHECK (
  "moq" > 0
  AND ("price_min_minor" IS NULL OR "price_min_minor" >= 0)
  AND ("price_max_minor" IS NULL OR "price_max_minor" >= 0)
  AND ("price_min_minor" IS NULL OR "price_max_minor" IS NULL OR "price_min_minor" <= "price_max_minor")
);
ALTER TABLE "rfqs" ADD CONSTRAINT "rfqs_qty_ck" CHECK ("quantity" > 0 AND ("target_price_minor" IS NULL OR "target_price_minor" >= 0));
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_money_ck" CHECK (
  "quantity" > 0 AND "version" >= 1 AND "unit_price_minor" >= 0 AND "freight_minor" >= 0
  AND "total_minor" = "quantity" * "unit_price_minor" + "freight_minor"
  AND ("parent_quotation_id" IS NULL OR "parent_quotation_id" <> "id")
);
ALTER TABLE "orders" ADD CONSTRAINT "orders_money_ck" CHECK (
  "subtotal_minor" >= 0 AND "shipping_cost_minor" >= 0
  AND "total_minor" = "subtotal_minor" + "shipping_cost_minor"
  AND "fx_rate_to_usd" > 0
);
-- An order is on hold exactly when it remembers the status it was on hold from.
ALTER TABLE "orders" ADD CONSTRAINT "orders_on_hold_ck" CHECK (
  ("status" = 'on_hold') = ("on_hold_from_status" IS NOT NULL)
  AND ("on_hold_from_status" IS NULL OR "on_hold_from_status" <> 'on_hold')
);
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_money_ck" CHECK (
  "quantity" > 0 AND "unit_price_minor" >= 0 AND "line_total_minor" = "quantity" * "unit_price_minor"
);
ALTER TABLE "payments" ADD CONSTRAINT "payments_money_ck" CHECK (
  "amount_minor" > 0 AND "received_amount_minor" >= 0 AND "received_amount_minor" <= "amount_minor"
  AND "refunded_amount_minor" >= 0 AND "refunded_amount_minor" <= "received_amount_minor"
);
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_money_ck" CHECK (
  "gross_minor" >= 0 AND "fees_minor" >= 0 AND "net_minor" = "gross_minor" - "fees_minor"
  AND "net_usd_minor" >= 0 AND "period_end" >= "period_start"
);
-- Two-person rule: a settlement over USD 50,000 (5,000,000 cents) requires a second Finance approval,
-- from a different user than the first, before it may move to processing or paid.
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_second_approval_ck" CHECK (
  ("net_usd_minor" <= 5000000 OR "requires_second_approval")
  AND ("first_approved_by_id" IS NULL OR "second_approved_by_id" IS NULL OR "first_approved_by_id" <> "second_approved_by_id")
  AND (NOT "requires_second_approval" OR "status" NOT IN ('processing', 'paid')
       OR ("first_approved_by_id" IS NOT NULL AND "second_approved_by_id" IS NOT NULL))
);
ALTER TABLE "settlement_items" ADD CONSTRAINT "settlement_items_money_ck" CHECK ("gross_minor" >= 0 AND "fee_minor" >= 0 AND "net_minor" = "gross_minor" - "fee_minor");
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_amount_ck" CHECK ("amount_minor" >= 0);
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_money_ck" CHECK (
  ("amount_claimed_minor" IS NULL OR "amount_claimed_minor" >= 0) AND ("refund_amount_minor" IS NULL OR "refund_amount_minor" >= 0)
);

-- ---------------------------------------------------------------------------------------------
-- Identity, membership and misc integrity.
-- ---------------------------------------------------------------------------------------------
ALTER TABLE "users" ADD CONSTRAINT "users_email_lower_ck" CHECK ("email" = lower("email"));
-- A membership points at exactly one company, matching its kind; buyer companies only have owner/manager/viewer.
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_kind_ck" CHECK (
  ("company_kind" = 'buyer' AND "buyer_company_id" IS NOT NULL AND "supplier_company_id" IS NULL
     AND "role" IN ('owner', 'manager', 'viewer'))
  OR ("company_kind" = 'supplier' AND "supplier_company_id" IS NOT NULL AND "buyer_company_id" IS NULL)
);
ALTER TABLE "team_invites" ADD CONSTRAINT "team_invites_kind_ck" CHECK (
  ("company_kind" = 'buyer' AND "buyer_company_id" IS NOT NULL AND "supplier_company_id" IS NULL
     AND "role" IN ('owner', 'manager', 'viewer'))
  OR ("company_kind" = 'supplier' AND "supplier_company_id" IS NOT NULL AND "buyer_company_id" IS NULL)
);
ALTER TABLE "supplier_companies" ADD CONSTRAINT "supplier_companies_ck" CHECK (
  "slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
  AND ("response_rate" IS NULL OR "response_rate" BETWEEN 0 AND 100)
  AND ("on_time_rate" IS NULL OR "on_time_rate" BETWEEN 0 AND 100)
);
ALTER TABLE "products" ADD CONSTRAINT "products_slug_ck" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$');
ALTER TABLE "categories" ADD CONSTRAINT "categories_slug_ck" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND ("parent_id" IS NULL OR "parent_id" <> "id"));
ALTER TABLE "feature_flags" ADD CONSTRAINT "feature_flags_key_ck" CHECK ("key" ~ '^[A-Z][A-Z0-9_]*$');
ALTER TABLE "file_objects" ADD CONSTRAINT "file_objects_ck" CHECK ("size_bytes" >= 0 AND "sha256" ~ '^[0-9a-f]{64}$');
ALTER TABLE "supplier_bank_accounts" ADD CONSTRAINT "supplier_bank_accounts_last4_ck" CHECK ("last4" ~ '^[0-9A-Za-z]{4}$');
ALTER TABLE "documents" ADD CONSTRAINT "documents_dates_ck" CHECK ("issued_at" IS NULL OR "expires_at" IS NULL OR "expires_at" >= "issued_at");
ALTER TABLE "impersonation_sessions" ADD CONSTRAINT "impersonation_sessions_ck" CHECK ("staff_id" <> "target_id" AND "expires_at" > "started_at");
ALTER TABLE "id_counter" ADD CONSTRAINT "id_counter_value_ck" CHECK ("value" >= 0);

-- ---------------------------------------------------------------------------------------------
-- Partial indexes (soft delete aware) for uniqueness and for cron scans.
-- ---------------------------------------------------------------------------------------------
-- At most one primary bank account per supplier.
CREATE UNIQUE INDEX "supplier_bank_accounts_one_primary" ON "supplier_bank_accounts" ("supplier_id") WHERE "is_primary" AND "deleted_at" IS NULL;
-- An accepted quotation produces at most one live order.
CREATE UNIQUE INDEX "orders_one_live_per_quotation" ON "orders" ("quotation_id") WHERE "quotation_id" IS NOT NULL AND "status" NOT IN ('cancelled', 'rejected');
-- Unread-notification badge lookups.
CREATE INDEX "notifications_unread_idx" ON "notifications" ("user_id", "created_at" DESC) WHERE "read_at" IS NULL;
-- Cron scans: orders waiting for acceptance, delivered orders waiting for confirmation.
CREATE INDEX "orders_pending_acceptance_idx" ON "orders" ("acceptance_deadline") WHERE "status" = 'pending_supplier_acceptance';
CREATE INDEX "orders_delivered_unconfirmed_idx" ON "orders" ("delivered_at") WHERE "status" = 'delivered' AND "delivery_confirmed_at" IS NULL;
-- Live (approved, not soft-deleted) products for category pages and search.
CREATE INDEX "products_live_idx" ON "products" ("category_id", "published_at" DESC) WHERE "status" = 'approved' AND "deleted_at" IS NULL;

-- ---------------------------------------------------------------------------------------------
-- Audit log is append-only: row changes and table truncation are rejected by the database itself.
-- ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION audit_logs_reject_change() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only: % is not allowed', TG_OP USING ERRCODE = 'restrict_violation';
END
$fn$;
CREATE TRIGGER "audit_logs_append_only" BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION audit_logs_reject_change();
CREATE TRIGGER "audit_logs_no_wipe" BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_reject_change();

-- ---------------------------------------------------------------------------------------------
-- Starting values of the public-ID counters (last issued number; next_public_id returns +1).
-- Chosen to continue the numbering of docs/spec/11-sample-data.md.
-- ---------------------------------------------------------------------------------------------
INSERT INTO "id_counter" ("prefix", "value") VALUES
  ('ORD', 24018), ('RFQ', 8821), ('INQ', 3306), ('QT', 1046), ('SHP', 7735), ('TKT', 8821),
  ('DSP', 107), ('SUP', 1014), ('BUY', 2008), ('PRD', 6301), ('INV', 4410), ('STL', 412),
  ('VC', 311), ('KB', 105), ('FR', 3)
ON CONFLICT ("prefix") DO UPDATE SET "value" = GREATEST("id_counter"."value", EXCLUDED."value");
