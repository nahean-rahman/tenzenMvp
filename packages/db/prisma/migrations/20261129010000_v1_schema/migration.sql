-- V1 schema (all entities). Generated from schema.prisma by `prisma migrate diff`, then edited:
--  * next_public_id() is created first because table defaults call it
--  * products.search_vector is a STORED generated tsvector (full-text search, C-17)
-- Rules that Prisma cannot express (CHECKs, triggers, counters) are in the next migration.

-- Atomically issues the next human-readable ID for a prefix, e.g. next_public_id('ORD') -> 'ORD-24019'.
-- Numbers are zero-padded to at least 4 digits. The counter row is locked until the transaction ends,
-- so IDs are gapless within committed transactions (a rolled-back transaction gives its number back).
CREATE OR REPLACE FUNCTION next_public_id(p_prefix text) RETURNS text
LANGUAGE plpgsql AS $fn$
DECLARE
  v bigint;
BEGIN
  IF p_prefix !~ '^[A-Z]{2,4}$' THEN
    RAISE EXCEPTION 'invalid public id prefix: %', p_prefix;
  END IF;
  INSERT INTO id_counter (prefix, value) VALUES (p_prefix, 1)
  ON CONFLICT (prefix) DO UPDATE SET value = id_counter.value + 1
  RETURNING value INTO v;
  -- not lpad(): it would cut numbers longer than four digits
  RETURN p_prefix || '-' || repeat('0', greatest(4 - length(v::text), 0)) || v::text;
END
$fn$;

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "user_status" AS ENUM ('pending_email', 'active', 'suspended', 'deactivated');

-- CreateEnum
CREATE TYPE "company_kind" AS ENUM ('buyer', 'supplier');

-- CreateEnum
CREATE TYPE "membership_role" AS ENUM ('owner', 'manager', 'sales', 'logistics', 'finance', 'viewer');

-- CreateEnum
CREATE TYPE "staff_role" AS ENUM ('super_admin', 'verification', 'moderator', 'operations', 'finance', 'disputes', 'support');

-- CreateEnum
CREATE TYPE "invite_status" AS ENUM ('pending', 'accepted', 'revoked', 'expired');

-- CreateEnum
CREATE TYPE "buyer_business_type" AS ENUM ('importer', 'brand', 'retailer', 'wholesaler', 'sourcing_agent', 'distributor');

-- CreateEnum
CREATE TYPE "supplier_company_type" AS ENUM ('manufacturer', 'trader', 'manufacturer_exporter', 'buying_house');

-- CreateEnum
CREATE TYPE "verification_level" AS ENUM ('unverified', 'verified', 'verified_exporter', 'audited');

-- CreateEnum
CREATE TYPE "supplier_status" AS ENUM ('pending', 'active', 'suspended');

-- CreateEnum
CREATE TYPE "contact_visibility" AS ENUM ('public', 'buyers_only', 'hidden');

-- CreateEnum
CREATE TYPE "category_visibility" AS ENUM ('public', 'hidden');

-- CreateEnum
CREATE TYPE "category_status" AS ENUM ('active', 'inactive');

-- CreateEnum
CREATE TYPE "attribute_type" AS ENUM ('text', 'number', 'select', 'multiselect', 'unit');

-- CreateEnum
CREATE TYPE "hs_level" AS ENUM ('chapter', 'heading', 'subheading');

-- CreateEnum
CREATE TYPE "price_type" AS ENUM ('fixed', 'range', 'tiered');

-- CreateEnum
CREATE TYPE "stock_type" AS ENUM ('in_stock', 'made_to_order');

-- CreateEnum
CREATE TYPE "product_status" AS ENUM ('draft', 'pending_review', 'approved', 'rejected', 'changes_requested', 'archived');

-- CreateEnum
CREATE TYPE "collection_status" AS ENUM ('draft', 'published', 'archived');

-- CreateEnum
CREATE TYPE "inquiry_status" AS ENUM ('sent', 'awaiting_supplier', 'replied', 'quoted', 'closed', 'converted_rfq', 'converted_order');

-- CreateEnum
CREATE TYPE "thread_type" AS ENUM ('inquiry', 'order', 'dispute', 'ticket');

-- CreateEnum
CREATE TYPE "rfq_visibility" AS ENUM ('all_verified', 'exporters_only', 'invited');

-- CreateEnum
CREATE TYPE "rfq_status" AS ENUM ('draft', 'published', 'quotes_received', 'shortlisted', 'awarded', 'closed', 'expired', 'cancelled', 'removed');

-- CreateEnum
CREATE TYPE "quotation_status" AS ENUM ('draft', 'submitted', 'revision_requested', 'revised', 'accepted', 'rejected', 'not_selected', 'expired', 'withdrawn');

-- CreateEnum
CREATE TYPE "order_status" AS ENUM ('draft', 'pending_supplier_acceptance', 'accepted', 'processing', 'ready_for_shipment', 'shipped', 'in_transit', 'delivered', 'payment_cleared', 'completed', 'cancelled', 'rejected', 'on_hold');

-- CreateEnum
CREATE TYPE "shipment_method" AS ENUM ('sea_fcl', 'sea_lcl', 'air', 'courier', 'road');

-- CreateEnum
CREATE TYPE "shipment_status" AS ENUM ('preparing', 'ready', 'booked', 'picked_up', 'at_origin_port', 'departed', 'in_transit', 'arrived', 'customs_cleared', 'out_for_delivery', 'delivered');

-- CreateEnum
CREATE TYPE "shipment_event_source" AS ENUM ('supplier', 'admin', 'carrier');

-- CreateEnum
CREATE TYPE "delivery_condition" AS ENUM ('good', 'damaged', 'short');

-- CreateEnum
CREATE TYPE "payment_status" AS ENUM ('awaiting', 'received', 'pending_clearance', 'cleared', 'settled', 'on_hold', 'refunded', 'partially_refunded');

-- CreateEnum
CREATE TYPE "settlement_status" AS ENUM ('scheduled', 'processing', 'paid', 'failed');

-- CreateEnum
CREATE TYPE "invoice_type" AS ENUM ('proforma', 'commercial', 'platform_fee');

-- CreateEnum
CREATE TYPE "verification_status" AS ENUM ('not_started', 'submitted', 'in_review', 'info_requested', 'resubmitted', 'approved', 'rejected', 'escalated');

-- CreateEnum
CREATE TYPE "document_kind" AS ENUM ('trade_license', 'tin_bin', 'ownership', 'factory_evidence', 'erc', 'irc', 'certification', 'audit_report', 'pi', 'ci', 'packing_list', 'bl', 'awb', 'coo', 'inspection', 'bank_certificate', 'other');

-- CreateEnum
CREATE TYPE "document_status" AS ENUM ('not_uploaded', 'pending_review', 'approved', 'rejected', 'info_requested', 'expiring', 'expired');

-- CreateEnum
CREATE TYPE "document_visibility" AS ENUM ('private', 'buyers', 'public');

-- CreateEnum
CREATE TYPE "document_owner_type" AS ENUM ('supplier_company', 'buyer_company', 'order', 'shipment', 'dispute');

-- CreateEnum
CREATE TYPE "dispute_status" AS ENUM ('open', 'investigating', 'waiting_info', 'resolved', 'closed');

-- CreateEnum
CREATE TYPE "dispute_decision" AS ENUM ('full_refund', 'partial_refund', 'replacement', 'claim_rejected', 'mutual_agreement');

-- CreateEnum
CREATE TYPE "dispute_priority" AS ENUM ('low', 'medium', 'high');

-- CreateEnum
CREATE TYPE "ticket_status" AS ENUM ('open', 'assigned', 'pending', 'resolved', 'closed');

-- CreateEnum
CREATE TYPE "ticket_priority" AS ENUM ('low', 'medium', 'high', 'urgent');

-- CreateEnum
CREATE TYPE "ticket_channel" AS ENUM ('web', 'email', 'chat', 'phone');

-- CreateEnum
CREATE TYPE "kb_status" AS ENUM ('draft', 'published', 'archived');

-- CreateEnum
CREATE TYPE "notification_channel" AS ENUM ('in_app', 'email');

-- CreateEnum
CREATE TYPE "saved_item_type" AS ENUM ('product', 'supplier', 'rfq');

-- CreateEnum
CREATE TYPE "flag_target" AS ENUM ('supplier', 'product', 'rfq', 'order');

-- CreateEnum
CREATE TYPE "flag_severity" AS ENUM ('low', 'medium', 'high');

-- CreateEnum
CREATE TYPE "flag_status" AS ENUM ('open', 'dismissed', 'actioned');

-- CreateEnum
CREATE TYPE "contact_message_status" AS ENUM ('new', 'handled', 'spam');

-- CreateEnum
CREATE TYPE "email_status" AS ENUM ('queued', 'sent', 'failed', 'skipped');

-- CreateEnum
CREATE TYPE "file_driver" AS ENUM ('local', 'blob');

-- CreateEnum
CREATE TYPE "file_visibility" AS ENUM ('private', 'public');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "email_verified" BOOLEAN NOT NULL DEFAULT false,
    "image" TEXT,
    "phone" TEXT,
    "status" "user_status" NOT NULL DEFAULT 'pending_email',
    "locale" TEXT NOT NULL DEFAULT 'en',
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "last_login_at" TIMESTAMPTZ(3),
    "two_factor_enabled" BOOLEAN NOT NULL DEFAULT false,
    "failed_login_count" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "token" TEXT NOT NULL,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL,
    "account_id" TEXT NOT NULL,
    "provider_id" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "access_token" TEXT,
    "refresh_token" TEXT,
    "id_token" TEXT,
    "access_token_expires_at" TIMESTAMPTZ(3),
    "refresh_token_expires_at" TIMESTAMPTZ(3),
    "scope" TEXT,
    "password" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verifications" (
    "id" UUID NOT NULL,
    "identifier" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "two_factors" (
    "id" UUID NOT NULL,
    "secret" TEXT NOT NULL,
    "backup_codes" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "verified" BOOLEAN NOT NULL DEFAULT true,
    "failed_verification_count" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "two_factors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "buyer_companies" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL DEFAULT next_public_id('BUY'),
    "name" TEXT NOT NULL,
    "business_type" "buyer_business_type" NOT NULL,
    "industry" TEXT,
    "website" TEXT,
    "country" CHAR(2) NOT NULL,
    "region" TEXT,
    "city" TEXT,
    "address" TEXT,
    "size" TEXT,
    "contact_user_id" UUID,
    "annual_volume_range" TEXT,
    "sourcing_categories" TEXT[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "buyer_companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_companies" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL DEFAULT next_public_id('SUP'),
    "legal_name" TEXT NOT NULL,
    "brand_name" TEXT,
    "slug" TEXT NOT NULL,
    "company_type" "supplier_company_type" NOT NULL,
    "established_year" INTEGER,
    "employee_range" TEXT,
    "employee_count" INTEGER,
    "website" TEXT,
    "country" CHAR(2) NOT NULL DEFAULT 'BD',
    "division" TEXT,
    "district" TEXT,
    "address" TEXT,
    "factory_area_sqft" INTEGER,
    "monthly_capacity" INTEGER,
    "capacity_unit" TEXT,
    "main_categories" TEXT[],
    "export_markets" TEXT[],
    "certifications" TEXT[],
    "annual_export_range" TEXT,
    "about" TEXT,
    "logo_url" TEXT,
    "cover_url" TEXT,
    "photo_urls" TEXT[],
    "verification_level" "verification_level" NOT NULL DEFAULT 'unverified',
    "status" "supplier_status" NOT NULL DEFAULT 'pending',
    "response_rate" DECIMAL(5,2),
    "avg_response_hours" DECIMAL(6,1),
    "on_time_rate" DECIMAL(5,2),
    "contact_visibility" "contact_visibility" NOT NULL DEFAULT 'buyers_only',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "supplier_companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "company_kind" "company_kind" NOT NULL,
    "buyer_company_id" UUID,
    "supplier_company_id" UUID,
    "role" "membership_role" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_role_assignments" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role" "staff_role" NOT NULL,
    "granted_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "staff_role_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "team_invites" (
    "id" UUID NOT NULL,
    "company_kind" "company_kind" NOT NULL,
    "buyer_company_id" UUID,
    "supplier_company_id" UUID,
    "email" TEXT NOT NULL,
    "role" "membership_role" NOT NULL,
    "token_hash" TEXT NOT NULL,
    "status" "invite_status" NOT NULL DEFAULT 'pending',
    "invited_by_id" UUID NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "accepted_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "team_invites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categories" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "parent_id" UUID,
    "position" INTEGER NOT NULL DEFAULT 0,
    "icon" TEXT,
    "description" TEXT,
    "visibility" "category_visibility" NOT NULL DEFAULT 'public',
    "status" "category_status" NOT NULL DEFAULT 'active',
    "hs_hint" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "category_attributes" (
    "id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "type" "attribute_type" NOT NULL,
    "options" TEXT[],
    "unit" TEXT,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "filterable" BOOLEAN NOT NULL DEFAULT false,
    "show_on_card" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "category_attributes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hs_codes" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "level" "hs_level" NOT NULL,
    "description" TEXT NOT NULL,
    "parent_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "hs_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "category_hs_codes" (
    "id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "hs_code_id" UUID NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "category_hs_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL DEFAULT next_public_id('PRD'),
    "supplier_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "hs_code_id" UUID,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "video_url" TEXT,
    "attributes" JSONB NOT NULL DEFAULT '{}',
    "materials" TEXT,
    "price_type" "price_type" NOT NULL DEFAULT 'range',
    "price_min_minor" BIGINT,
    "price_max_minor" BIGINT,
    "price_tiers" JSONB,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "moq" INTEGER NOT NULL,
    "unit" TEXT NOT NULL,
    "stock_type" "stock_type" NOT NULL DEFAULT 'made_to_order',
    "available_qty" INTEGER,
    "monthly_capacity" INTEGER,
    "lead_time_min_days" INTEGER,
    "lead_time_days" INTEGER,
    "lead_time_tiers" JSONB,
    "packaging" TEXT,
    "certifications" TEXT[],
    "export_markets" TEXT[],
    "port_of_loading" TEXT,
    "incoterms" TEXT[],
    "sample_policy" TEXT,
    "status" "product_status" NOT NULL DEFAULT 'draft',
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "views" INTEGER NOT NULL DEFAULT 0,
    "published_at" TIMESTAMPTZ(3),
    "search_vector" tsvector GENERATED ALWAYS AS (
        setweight(to_tsvector('english', coalesce("name", '')), 'A') ||
        setweight(to_tsvector('english', coalesce("materials", '')), 'B') ||
        setweight(to_tsvector('english', coalesce("description", '')), 'C') ||
        setweight(to_tsvector('english', coalesce("attributes", '{}'::jsonb)), 'D')
    ) STORED,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_revisions" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "revision_no" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "status" "product_status" NOT NULL DEFAULT 'pending_review',
    "submitted_by_id" UUID,
    "submitted_at" TIMESTAMPTZ(3),
    "reviewed_by_id" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "reason_code" TEXT,
    "comments" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "product_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_images" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "file_object_id" UUID,
    "url" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "alt" TEXT,
    "is_sample" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "product_images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collections" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "banner_url" TEXT,
    "status" "collection_status" NOT NULL DEFAULT 'draft',
    "position" INTEGER NOT NULL DEFAULT 0,
    "starts_at" TIMESTAMPTZ(3),
    "ends_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "collections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collection_items" (
    "id" UUID NOT NULL,
    "collection_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "collection_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inquiries" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL DEFAULT next_public_id('INQ'),
    "buyer_company_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "product_id" UUID,
    "created_by_id" UUID NOT NULL,
    "quantity" INTEGER,
    "unit" TEXT,
    "quote_requested" BOOLEAN NOT NULL DEFAULT false,
    "status" "inquiry_status" NOT NULL DEFAULT 'sent',
    "assigned_to_id" UUID,
    "last_message_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "inquiries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" UUID NOT NULL,
    "thread_type" "thread_type" NOT NULL,
    "thread_id" UUID NOT NULL,
    "sender_id" UUID,
    "body" TEXT NOT NULL,
    "attachment_file_ids" UUID[],
    "is_internal" BOOLEAN NOT NULL DEFAULT false,
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rfqs" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL DEFAULT next_public_id('RFQ'),
    "buyer_company_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "category_id" UUID,
    "description" TEXT NOT NULL,
    "attachment_file_ids" UUID[],
    "quantity" INTEGER NOT NULL,
    "unit" TEXT NOT NULL,
    "target_price_minor" BIGINT,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "frequency" TEXT,
    "destination_country" CHAR(2),
    "destination_port" TEXT,
    "incoterm" TEXT,
    "shipping_method" "shipment_method",
    "required_by" DATE,
    "packaging" TEXT,
    "payment_preference" TEXT,
    "certifications_required" TEXT[],
    "visibility" "rfq_visibility" NOT NULL DEFAULT 'all_verified',
    "deadline" TIMESTAMPTZ(3) NOT NULL,
    "status" "rfq_status" NOT NULL DEFAULT 'draft',
    "published_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "quote_count" INTEGER NOT NULL DEFAULT 0,
    "removed_reason" TEXT,
    "awarded_quotation_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "rfqs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rfq_invites" (
    "id" UUID NOT NULL,
    "rfq_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rfq_invites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quotations" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL DEFAULT next_public_id('QT'),
    "supplier_id" UUID NOT NULL,
    "buyer_company_id" UUID NOT NULL,
    "rfq_id" UUID,
    "inquiry_id" UUID,
    "product_id" UUID,
    "created_by_id" UUID,
    "parent_quotation_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "items" JSONB NOT NULL DEFAULT '[]',
    "quantity" INTEGER NOT NULL,
    "unit" TEXT NOT NULL,
    "unit_price_minor" BIGINT NOT NULL,
    "freight_minor" BIGINT NOT NULL DEFAULT 0,
    "total_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "moq" INTEGER,
    "lead_time_days" INTEGER,
    "incoterm" TEXT,
    "port" TEXT,
    "payment_terms" TEXT,
    "valid_until" DATE,
    "sample_terms" TEXT,
    "attachment_file_ids" UUID[],
    "notes" TEXT,
    "status" "quotation_status" NOT NULL DEFAULT 'draft',
    "shortlisted" BOOLEAN NOT NULL DEFAULT false,
    "shortlisted_at" TIMESTAMPTZ(3),
    "submitted_at" TIMESTAMPTZ(3),
    "decided_at" TIMESTAMPTZ(3),
    "revision_request_note" TEXT,
    "withdrawn_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "quotations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL DEFAULT next_public_id('ORD'),
    "buyer_company_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "quotation_id" UUID,
    "created_by_id" UUID NOT NULL,
    "status" "order_status" NOT NULL DEFAULT 'draft',
    "subtotal_minor" BIGINT NOT NULL,
    "shipping_cost_minor" BIGINT NOT NULL DEFAULT 0,
    "total_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "fx_rate_to_usd" DECIMAL(18,8) NOT NULL DEFAULT 1,
    "incoterm" TEXT,
    "payment_terms" TEXT,
    "ship_to" JSONB,
    "buyer_po_number" TEXT,
    "forwarder_note" TEXT,
    "has_open_dispute" BOOLEAN NOT NULL DEFAULT false,
    "status_changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submitted_at" TIMESTAMPTZ(3),
    "acceptance_deadline" TIMESTAMPTZ(3),
    "accepted_at" TIMESTAMPTZ(3),
    "delivered_at" TIMESTAMPTZ(3),
    "delivery_confirmed_at" TIMESTAMPTZ(3),
    "auto_confirmed" BOOLEAN NOT NULL DEFAULT false,
    "clearance_eligible_at" TIMESTAMPTZ(3),
    "cleared_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "cancel_reason" TEXT,
    "on_hold_from_status" "order_status",
    "on_hold_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_items" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "product_id" UUID,
    "position" INTEGER NOT NULL DEFAULT 0,
    "name" TEXT NOT NULL,
    "specs" JSONB,
    "quantity" INTEGER NOT NULL,
    "unit" TEXT NOT NULL,
    "unit_price_minor" BIGINT NOT NULL,
    "line_total_minor" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipments" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL DEFAULT next_public_id('SHP'),
    "order_id" UUID NOT NULL,
    "method" "shipment_method" NOT NULL,
    "carrier" TEXT,
    "tracking_number" TEXT,
    "container_no" TEXT,
    "origin" TEXT,
    "destination" TEXT,
    "pickup_date" DATE,
    "dispatch_date" DATE,
    "etd" DATE,
    "eta" DATE,
    "status" "shipment_status" NOT NULL DEFAULT 'preparing',
    "delayed" BOOLEAN NOT NULL DEFAULT false,
    "delay_reason" TEXT,
    "new_eta" DATE,
    "missing_tracking" BOOLEAN NOT NULL DEFAULT false,
    "exception_type" TEXT,
    "delivered_at" TIMESTAMPTZ(3),
    "delivery_condition" "delivery_condition",
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "shipments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipment_events" (
    "id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "status" "shipment_status" NOT NULL,
    "location" TEXT,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "note" TEXT,
    "source" "shipment_event_source" NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "shipment_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "received_amount_minor" BIGINT NOT NULL DEFAULT 0,
    "refunded_amount_minor" BIGINT NOT NULL DEFAULT 0,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "label" TEXT,
    "method_note" TEXT,
    "status" "payment_status" NOT NULL DEFAULT 'awaiting',
    "received_at" TIMESTAMPTZ(3),
    "clearance_eligible_at" TIMESTAMPTZ(3),
    "cleared_at" TIMESTAMPTZ(3),
    "cleared_by_id" UUID,
    "recorded_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settlements" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL DEFAULT next_public_id('STL'),
    "supplier_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "gross_minor" BIGINT NOT NULL,
    "fees_minor" BIGINT NOT NULL DEFAULT 0,
    "net_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "net_usd_minor" BIGINT NOT NULL,
    "payout_reference" TEXT,
    "bank_last4" CHAR(4),
    "status" "settlement_status" NOT NULL DEFAULT 'scheduled',
    "paid_at" TIMESTAMPTZ(3),
    "failed_reason" TEXT,
    "requires_second_approval" BOOLEAN NOT NULL DEFAULT false,
    "created_by_id" UUID,
    "first_approved_by_id" UUID,
    "first_approved_at" TIMESTAMPTZ(3),
    "second_approved_by_id" UUID,
    "second_approved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "settlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settlement_items" (
    "id" UUID NOT NULL,
    "settlement_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "payment_id" UUID,
    "gross_minor" BIGINT NOT NULL,
    "fee_minor" BIGINT NOT NULL DEFAULT 0,
    "net_minor" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "settlement_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL DEFAULT next_public_id('INV'),
    "order_id" UUID NOT NULL,
    "type" "invoice_type" NOT NULL,
    "number" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "file_object_id" UUID,
    "pdf_url" TEXT,
    "issued_at" TIMESTAMPTZ(3) NOT NULL,
    "issued_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_cases" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL DEFAULT next_public_id('VC'),
    "supplier_id" UUID NOT NULL,
    "level_requested" "verification_level" NOT NULL,
    "status" "verification_status" NOT NULL DEFAULT 'not_started',
    "assigned_to_id" UUID,
    "submitted_at" TIMESTAMPTZ(3),
    "decided_at" TIMESTAMPTZ(3),
    "decided_by_id" UUID,
    "decision_reason" TEXT,
    "escalated_at" TIMESTAMPTZ(3),
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "verification_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL,
    "owner_type" "document_owner_type" NOT NULL,
    "owner_id" UUID NOT NULL,
    "verification_case_id" UUID,
    "kind" "document_kind" NOT NULL,
    "file_object_id" UUID,
    "file_name" TEXT,
    "size_bytes" INTEGER,
    "number" TEXT,
    "issuer" TEXT,
    "issued_at" DATE,
    "expires_at" DATE,
    "status" "document_status" NOT NULL DEFAULT 'pending_review',
    "reviewer_id" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "reject_reason_code" TEXT,
    "comment" TEXT,
    "visibility" "document_visibility" NOT NULL DEFAULT 'private',
    "review_data" JSONB,
    "uploaded_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "disputes" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL DEFAULT next_public_id('DSP'),
    "order_id" UUID NOT NULL,
    "opened_by_id" UUID NOT NULL,
    "opened_by_kind" "company_kind" NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "amount_claimed_minor" BIGINT,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "priority" "dispute_priority" NOT NULL DEFAULT 'medium',
    "status" "dispute_status" NOT NULL DEFAULT 'open',
    "owner_id" UUID,
    "decision" "dispute_decision",
    "resolution_notes" TEXT,
    "refund_amount_minor" BIGINT,
    "first_response_due" TIMESTAMPTZ(3),
    "resolved_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "disputes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidence" (
    "id" UUID NOT NULL,
    "dispute_id" UUID NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "file_object_id" UUID,
    "file_url" TEXT,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tickets" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL DEFAULT next_public_id('TKT'),
    "requester_id" UUID NOT NULL,
    "company_kind" "company_kind",
    "buyer_company_id" UUID,
    "supplier_company_id" UUID,
    "channel" "ticket_channel" NOT NULL DEFAULT 'web',
    "category" TEXT NOT NULL,
    "priority" "ticket_priority" NOT NULL DEFAULT 'medium',
    "status" "ticket_status" NOT NULL DEFAULT 'open',
    "assignee_id" UUID,
    "subject" TEXT NOT NULL,
    "description" TEXT,
    "related_type" TEXT,
    "related_id" UUID,
    "first_response_due" TIMESTAMPTZ(3),
    "resolution_due" TIMESTAMPTZ(3),
    "first_responded_at" TIMESTAMPTZ(3),
    "resolved_at" TIMESTAMPTZ(3),
    "closed_at" TIMESTAMPTZ(3),
    "resolution_type" TEXT,
    "resolution_summary" TEXT,
    "sla_paused_ms" BIGINT NOT NULL DEFAULT 0,
    "sla_paused_at" TIMESTAMPTZ(3),
    "reopened_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ticket_messages" (
    "id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "sender_id" UUID,
    "body" TEXT NOT NULL,
    "is_internal" BOOLEAN NOT NULL DEFAULT false,
    "attachment_file_ids" UUID[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ticket_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kb_articles" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL DEFAULT next_public_id('KB'),
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "tags" TEXT[],
    "status" "kb_status" NOT NULL DEFAULT 'draft',
    "author_id" UUID,
    "published_at" TIMESTAMPTZ(3),
    "helpful_yes" INTEGER NOT NULL DEFAULT 0,
    "helpful_no" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "kb_articles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "link" TEXT,
    "data" JSONB,
    "channel" "notification_channel" NOT NULL DEFAULT 'in_app',
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preferences" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "event_key" TEXT NOT NULL,
    "email_enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saved_items" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "item_type" "saved_item_type" NOT NULL,
    "item_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "saved_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saved_searches" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "query" JSONB NOT NULL,
    "alerts_enabled" BOOLEAN NOT NULL DEFAULT false,
    "last_run_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "saved_searches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recent_views" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "viewed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recent_views_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "actor_id" UUID,
    "actor_role" TEXT,
    "impersonator_id" UUID,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID,
    "entity_public_id" TEXT,
    "before" JSONB,
    "after" JSONB,
    "metadata" JSONB,
    "ip" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feature_flags" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "description" TEXT,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "feature_flags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_settings" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "description" TEXT,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "system_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fx_rates" (
    "id" UUID NOT NULL,
    "base" CHAR(3) NOT NULL,
    "quote" CHAR(3) NOT NULL,
    "rate" DECIMAL(18,8) NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "effective_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fx_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "flag_rules" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL DEFAULT next_public_id('FR'),
    "name" TEXT NOT NULL,
    "description" TEXT,
    "target" "flag_target" NOT NULL,
    "conditions" JSONB NOT NULL,
    "severity" "flag_severity" NOT NULL DEFAULT 'medium',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "flag_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_flags" (
    "id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "rule_id" UUID,
    "reason" TEXT NOT NULL,
    "severity" "flag_severity" NOT NULL DEFAULT 'medium',
    "status" "flag_status" NOT NULL DEFAULT 'open',
    "resolved_by_id" UUID,
    "resolved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "supplier_flags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contact_messages" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "subject" TEXT,
    "message" TEXT NOT NULL,
    "status" "contact_message_status" NOT NULL DEFAULT 'new',
    "ip" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "contact_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_outbox" (
    "id" UUID NOT NULL,
    "to_email" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "html" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "template" TEXT,
    "status" "email_status" NOT NULL DEFAULT 'queued',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "sent_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "email_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "file_objects" (
    "id" UUID NOT NULL,
    "storage_key" TEXT NOT NULL,
    "driver" "file_driver" NOT NULL DEFAULT 'local',
    "visibility" "file_visibility" NOT NULL DEFAULT 'private',
    "mime" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "original_name" TEXT,
    "purpose" TEXT,
    "owner_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "file_objects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_bank_accounts" (
    "id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "bank_name" TEXT NOT NULL,
    "account_name_enc" BYTEA NOT NULL,
    "account_number_enc" BYTEA NOT NULL,
    "branch_enc" BYTEA,
    "swift_routing_enc" BYTEA,
    "last4" CHAR(4) NOT NULL,
    "enc_key_version" INTEGER NOT NULL DEFAULT 1,
    "is_primary" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "supplier_bank_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "impersonation_sessions" (
    "id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "target_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "ended_at" TIMESTAMPTZ(3),
    "ended_reason" TEXT,
    "ip" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "impersonation_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_status_idx" ON "users"("status");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_key" ON "sessions"("token");

-- CreateIndex
CREATE INDEX "sessions_user_id_idx" ON "sessions"("user_id");

-- CreateIndex
CREATE INDEX "sessions_expires_at_idx" ON "sessions"("expires_at");

-- CreateIndex
CREATE INDEX "accounts_user_id_idx" ON "accounts"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_provider_id_account_id_key" ON "accounts"("provider_id", "account_id");

-- CreateIndex
CREATE INDEX "verifications_identifier_idx" ON "verifications"("identifier");

-- CreateIndex
CREATE INDEX "two_factors_user_id_idx" ON "two_factors"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "buyer_companies_public_id_key" ON "buyer_companies"("public_id");

-- CreateIndex
CREATE INDEX "buyer_companies_country_idx" ON "buyer_companies"("country");

-- CreateIndex
CREATE INDEX "buyer_companies_name_idx" ON "buyer_companies" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "buyer_companies_contact_user_id_idx" ON "buyer_companies"("contact_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_companies_public_id_key" ON "supplier_companies"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_companies_slug_key" ON "supplier_companies"("slug");

-- CreateIndex
CREATE INDEX "supplier_companies_verification_level_status_idx" ON "supplier_companies"("verification_level", "status");

-- CreateIndex
CREATE INDEX "supplier_companies_status_idx" ON "supplier_companies"("status");

-- CreateIndex
CREATE INDEX "supplier_companies_district_idx" ON "supplier_companies"("district");

-- CreateIndex
CREATE INDEX "supplier_companies_company_type_idx" ON "supplier_companies"("company_type");

-- CreateIndex
CREATE INDEX "supplier_companies_legal_name_idx" ON "supplier_companies" USING GIN ("legal_name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "supplier_companies_brand_name_idx" ON "supplier_companies" USING GIN ("brand_name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "supplier_companies_export_markets_idx" ON "supplier_companies" USING GIN ("export_markets");

-- CreateIndex
CREATE INDEX "supplier_companies_main_categories_idx" ON "supplier_companies" USING GIN ("main_categories");

-- CreateIndex
CREATE INDEX "supplier_companies_certifications_idx" ON "supplier_companies" USING GIN ("certifications");

-- CreateIndex
CREATE INDEX "memberships_buyer_company_id_idx" ON "memberships"("buyer_company_id");

-- CreateIndex
CREATE INDEX "memberships_supplier_company_id_idx" ON "memberships"("supplier_company_id");

-- CreateIndex
CREATE UNIQUE INDEX "memberships_user_id_company_kind_key" ON "memberships"("user_id", "company_kind");

-- CreateIndex
CREATE INDEX "staff_role_assignments_granted_by_id_idx" ON "staff_role_assignments"("granted_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_role_assignments_user_id_role_key" ON "staff_role_assignments"("user_id", "role");

-- CreateIndex
CREATE UNIQUE INDEX "team_invites_token_hash_key" ON "team_invites"("token_hash");

-- CreateIndex
CREATE INDEX "team_invites_email_idx" ON "team_invites"("email");

-- CreateIndex
CREATE INDEX "team_invites_buyer_company_id_status_idx" ON "team_invites"("buyer_company_id", "status");

-- CreateIndex
CREATE INDEX "team_invites_supplier_company_id_status_idx" ON "team_invites"("supplier_company_id", "status");

-- CreateIndex
CREATE INDEX "team_invites_invited_by_id_idx" ON "team_invites"("invited_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "categories_slug_key" ON "categories"("slug");

-- CreateIndex
CREATE INDEX "categories_parent_id_position_idx" ON "categories"("parent_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "category_attributes_category_id_key_key" ON "category_attributes"("category_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "hs_codes_code_key" ON "hs_codes"("code");

-- CreateIndex
CREATE INDEX "hs_codes_level_idx" ON "hs_codes"("level");

-- CreateIndex
CREATE INDEX "hs_codes_description_idx" ON "hs_codes" USING GIN ("description" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "hs_codes_parent_id_idx" ON "hs_codes"("parent_id");

-- CreateIndex
CREATE INDEX "category_hs_codes_hs_code_id_idx" ON "category_hs_codes"("hs_code_id");

-- CreateIndex
CREATE UNIQUE INDEX "category_hs_codes_category_id_hs_code_id_key" ON "category_hs_codes"("category_id", "hs_code_id");

-- CreateIndex
CREATE UNIQUE INDEX "products_public_id_key" ON "products"("public_id");

-- CreateIndex
CREATE INDEX "products_category_id_status_idx" ON "products"("category_id", "status");

-- CreateIndex
CREATE INDEX "products_supplier_id_status_idx" ON "products"("supplier_id", "status");

-- CreateIndex
CREATE INDEX "products_status_published_at_idx" ON "products"("status", "published_at");

-- CreateIndex
CREATE INDEX "products_featured_idx" ON "products"("featured");

-- CreateIndex
CREATE INDEX "products_price_min_minor_idx" ON "products"("price_min_minor");

-- CreateIndex
CREATE INDEX "products_moq_idx" ON "products"("moq");

-- CreateIndex
CREATE INDEX "products_certifications_idx" ON "products" USING GIN ("certifications");

-- CreateIndex
CREATE INDEX "products_export_markets_idx" ON "products" USING GIN ("export_markets");

-- CreateIndex
CREATE INDEX "products_search_vector_idx" ON "products" USING GIN ("search_vector");

-- CreateIndex
CREATE INDEX "products_name_idx" ON "products" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "products_hs_code_id_idx" ON "products"("hs_code_id");

-- CreateIndex
CREATE UNIQUE INDEX "products_supplier_id_slug_key" ON "products"("supplier_id", "slug");

-- CreateIndex
CREATE INDEX "product_revisions_status_submitted_at_idx" ON "product_revisions"("status", "submitted_at");

-- CreateIndex
CREATE INDEX "product_revisions_submitted_by_id_idx" ON "product_revisions"("submitted_by_id");

-- CreateIndex
CREATE INDEX "product_revisions_reviewed_by_id_idx" ON "product_revisions"("reviewed_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_revisions_product_id_revision_no_key" ON "product_revisions"("product_id", "revision_no");

-- CreateIndex
CREATE INDEX "product_images_product_id_position_idx" ON "product_images"("product_id", "position");

-- CreateIndex
CREATE INDEX "product_images_file_object_id_idx" ON "product_images"("file_object_id");

-- CreateIndex
CREATE UNIQUE INDEX "collections_slug_key" ON "collections"("slug");

-- CreateIndex
CREATE INDEX "collections_status_position_idx" ON "collections"("status", "position");

-- CreateIndex
CREATE INDEX "collection_items_product_id_idx" ON "collection_items"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "collection_items_collection_id_product_id_key" ON "collection_items"("collection_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "inquiries_public_id_key" ON "inquiries"("public_id");

-- CreateIndex
CREATE INDEX "inquiries_buyer_company_id_status_idx" ON "inquiries"("buyer_company_id", "status");

-- CreateIndex
CREATE INDEX "inquiries_supplier_id_status_idx" ON "inquiries"("supplier_id", "status");

-- CreateIndex
CREATE INDEX "inquiries_product_id_idx" ON "inquiries"("product_id");

-- CreateIndex
CREATE INDEX "inquiries_last_message_at_idx" ON "inquiries"("last_message_at");

-- CreateIndex
CREATE INDEX "inquiries_created_by_id_idx" ON "inquiries"("created_by_id");

-- CreateIndex
CREATE INDEX "inquiries_assigned_to_id_idx" ON "inquiries"("assigned_to_id");

-- CreateIndex
CREATE INDEX "messages_thread_type_thread_id_created_at_idx" ON "messages"("thread_type", "thread_id", "created_at");

-- CreateIndex
CREATE INDEX "messages_sender_id_idx" ON "messages"("sender_id");

-- CreateIndex
CREATE UNIQUE INDEX "rfqs_public_id_key" ON "rfqs"("public_id");

-- CreateIndex
CREATE INDEX "rfqs_status_category_id_idx" ON "rfqs"("status", "category_id");

-- CreateIndex
CREATE INDEX "rfqs_status_deadline_idx" ON "rfqs"("status", "deadline");

-- CreateIndex
CREATE INDEX "rfqs_buyer_company_id_status_idx" ON "rfqs"("buyer_company_id", "status");

-- CreateIndex
CREATE INDEX "rfqs_created_by_id_idx" ON "rfqs"("created_by_id");

-- CreateIndex
CREATE INDEX "rfqs_category_id_idx" ON "rfqs"("category_id");

-- CreateIndex
CREATE INDEX "rfqs_awarded_quotation_id_idx" ON "rfqs"("awarded_quotation_id");

-- CreateIndex
CREATE INDEX "rfq_invites_supplier_id_idx" ON "rfq_invites"("supplier_id");

-- CreateIndex
CREATE UNIQUE INDEX "rfq_invites_rfq_id_supplier_id_key" ON "rfq_invites"("rfq_id", "supplier_id");

-- CreateIndex
CREATE UNIQUE INDEX "quotations_public_id_key" ON "quotations"("public_id");

-- CreateIndex
CREATE INDEX "quotations_rfq_id_status_idx" ON "quotations"("rfq_id", "status");

-- CreateIndex
CREATE INDEX "quotations_supplier_id_status_idx" ON "quotations"("supplier_id", "status");

-- CreateIndex
CREATE INDEX "quotations_buyer_company_id_status_idx" ON "quotations"("buyer_company_id", "status");

-- CreateIndex
CREATE INDEX "quotations_inquiry_id_idx" ON "quotations"("inquiry_id");

-- CreateIndex
CREATE INDEX "quotations_valid_until_idx" ON "quotations"("valid_until");

-- CreateIndex
CREATE INDEX "quotations_product_id_idx" ON "quotations"("product_id");

-- CreateIndex
CREATE INDEX "quotations_created_by_id_idx" ON "quotations"("created_by_id");

-- CreateIndex
CREATE INDEX "quotations_parent_quotation_id_idx" ON "quotations"("parent_quotation_id");

-- CreateIndex
CREATE UNIQUE INDEX "orders_public_id_key" ON "orders"("public_id");

-- CreateIndex
CREATE INDEX "orders_buyer_company_id_status_idx" ON "orders"("buyer_company_id", "status");

-- CreateIndex
CREATE INDEX "orders_supplier_id_status_idx" ON "orders"("supplier_id", "status");

-- CreateIndex
CREATE INDEX "orders_status_idx" ON "orders"("status");

-- CreateIndex
CREATE INDEX "orders_status_acceptance_deadline_idx" ON "orders"("status", "acceptance_deadline");

-- CreateIndex
CREATE INDEX "orders_status_delivered_at_idx" ON "orders"("status", "delivered_at");

-- CreateIndex
CREATE INDEX "orders_status_clearance_eligible_at_idx" ON "orders"("status", "clearance_eligible_at");

-- CreateIndex
CREATE INDEX "orders_quotation_id_idx" ON "orders"("quotation_id");

-- CreateIndex
CREATE INDEX "orders_created_by_id_idx" ON "orders"("created_by_id");

-- CreateIndex
CREATE INDEX "order_items_order_id_idx" ON "order_items"("order_id");

-- CreateIndex
CREATE INDEX "order_items_product_id_idx" ON "order_items"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "shipments_public_id_key" ON "shipments"("public_id");

-- CreateIndex
CREATE INDEX "shipments_order_id_idx" ON "shipments"("order_id");

-- CreateIndex
CREATE INDEX "shipments_status_eta_idx" ON "shipments"("status", "eta");

-- CreateIndex
CREATE INDEX "shipments_tracking_number_idx" ON "shipments"("tracking_number");

-- CreateIndex
CREATE INDEX "shipment_events_shipment_id_occurred_at_idx" ON "shipment_events"("shipment_id", "occurred_at");

-- CreateIndex
CREATE INDEX "shipment_events_created_by_id_idx" ON "shipment_events"("created_by_id");

-- CreateIndex
CREATE INDEX "payments_order_id_idx" ON "payments"("order_id");

-- CreateIndex
CREATE INDEX "payments_status_clearance_eligible_at_idx" ON "payments"("status", "clearance_eligible_at");

-- CreateIndex
CREATE INDEX "payments_cleared_by_id_idx" ON "payments"("cleared_by_id");

-- CreateIndex
CREATE INDEX "payments_recorded_by_id_idx" ON "payments"("recorded_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "settlements_public_id_key" ON "settlements"("public_id");

-- CreateIndex
CREATE INDEX "settlements_supplier_id_status_idx" ON "settlements"("supplier_id", "status");

-- CreateIndex
CREATE INDEX "settlements_status_period_end_idx" ON "settlements"("status", "period_end");

-- CreateIndex
CREATE INDEX "settlements_created_by_id_idx" ON "settlements"("created_by_id");

-- CreateIndex
CREATE INDEX "settlements_first_approved_by_id_idx" ON "settlements"("first_approved_by_id");

-- CreateIndex
CREATE INDEX "settlements_second_approved_by_id_idx" ON "settlements"("second_approved_by_id");

-- CreateIndex
CREATE INDEX "settlement_items_order_id_idx" ON "settlement_items"("order_id");

-- CreateIndex
CREATE INDEX "settlement_items_payment_id_idx" ON "settlement_items"("payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "settlement_items_settlement_id_order_id_key" ON "settlement_items"("settlement_id", "order_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_public_id_key" ON "invoices"("public_id");

-- CreateIndex
CREATE INDEX "invoices_order_id_idx" ON "invoices"("order_id");

-- CreateIndex
CREATE INDEX "invoices_file_object_id_idx" ON "invoices"("file_object_id");

-- CreateIndex
CREATE INDEX "invoices_issued_by_id_idx" ON "invoices"("issued_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_order_id_type_number_key" ON "invoices"("order_id", "type", "number");

-- CreateIndex
CREATE UNIQUE INDEX "verification_cases_public_id_key" ON "verification_cases"("public_id");

-- CreateIndex
CREATE INDEX "verification_cases_supplier_id_idx" ON "verification_cases"("supplier_id");

-- CreateIndex
CREATE INDEX "verification_cases_status_submitted_at_idx" ON "verification_cases"("status", "submitted_at");

-- CreateIndex
CREATE INDEX "verification_cases_assigned_to_id_status_idx" ON "verification_cases"("assigned_to_id", "status");

-- CreateIndex
CREATE INDEX "verification_cases_decided_by_id_idx" ON "verification_cases"("decided_by_id");

-- CreateIndex
CREATE INDEX "documents_owner_type_owner_id_idx" ON "documents"("owner_type", "owner_id");

-- CreateIndex
CREATE INDEX "documents_verification_case_id_idx" ON "documents"("verification_case_id");

-- CreateIndex
CREATE INDEX "documents_status_idx" ON "documents"("status");

-- CreateIndex
CREATE INDEX "documents_expires_at_idx" ON "documents"("expires_at");

-- CreateIndex
CREATE INDEX "documents_file_object_id_idx" ON "documents"("file_object_id");

-- CreateIndex
CREATE INDEX "documents_reviewer_id_idx" ON "documents"("reviewer_id");

-- CreateIndex
CREATE INDEX "documents_uploaded_by_id_idx" ON "documents"("uploaded_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "disputes_public_id_key" ON "disputes"("public_id");

-- CreateIndex
CREATE INDEX "disputes_order_id_idx" ON "disputes"("order_id");

-- CreateIndex
CREATE INDEX "disputes_status_priority_idx" ON "disputes"("status", "priority");

-- CreateIndex
CREATE INDEX "disputes_owner_id_status_idx" ON "disputes"("owner_id", "status");

-- CreateIndex
CREATE INDEX "disputes_opened_by_id_idx" ON "disputes"("opened_by_id");

-- CreateIndex
CREATE INDEX "evidence_dispute_id_idx" ON "evidence"("dispute_id");

-- CreateIndex
CREATE INDEX "evidence_uploaded_by_id_idx" ON "evidence"("uploaded_by_id");

-- CreateIndex
CREATE INDEX "evidence_file_object_id_idx" ON "evidence"("file_object_id");

-- CreateIndex
CREATE UNIQUE INDEX "tickets_public_id_key" ON "tickets"("public_id");

-- CreateIndex
CREATE INDEX "tickets_status_priority_idx" ON "tickets"("status", "priority");

-- CreateIndex
CREATE INDEX "tickets_assignee_id_status_idx" ON "tickets"("assignee_id", "status");

-- CreateIndex
CREATE INDEX "tickets_resolution_due_idx" ON "tickets"("resolution_due");

-- CreateIndex
CREATE INDEX "tickets_requester_id_idx" ON "tickets"("requester_id");

-- CreateIndex
CREATE INDEX "tickets_related_type_related_id_idx" ON "tickets"("related_type", "related_id");

-- CreateIndex
CREATE INDEX "tickets_buyer_company_id_idx" ON "tickets"("buyer_company_id");

-- CreateIndex
CREATE INDEX "tickets_supplier_company_id_idx" ON "tickets"("supplier_company_id");

-- CreateIndex
CREATE INDEX "ticket_messages_ticket_id_created_at_idx" ON "ticket_messages"("ticket_id", "created_at");

-- CreateIndex
CREATE INDEX "ticket_messages_sender_id_idx" ON "ticket_messages"("sender_id");

-- CreateIndex
CREATE UNIQUE INDEX "kb_articles_public_id_key" ON "kb_articles"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "kb_articles_slug_key" ON "kb_articles"("slug");

-- CreateIndex
CREATE INDEX "kb_articles_status_category_idx" ON "kb_articles"("status", "category");

-- CreateIndex
CREATE INDEX "kb_articles_author_id_idx" ON "kb_articles"("author_id");

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_created_at_idx" ON "notifications"("user_id", "read_at", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "notification_preferences_user_id_event_key_key" ON "notification_preferences"("user_id", "event_key");

-- CreateIndex
CREATE INDEX "saved_items_item_type_item_id_idx" ON "saved_items"("item_type", "item_id");

-- CreateIndex
CREATE UNIQUE INDEX "saved_items_user_id_item_type_item_id_key" ON "saved_items"("user_id", "item_type", "item_id");

-- CreateIndex
CREATE INDEX "saved_searches_user_id_idx" ON "saved_searches"("user_id");

-- CreateIndex
CREATE INDEX "recent_views_user_id_viewed_at_idx" ON "recent_views"("user_id", "viewed_at");

-- CreateIndex
CREATE INDEX "recent_views_product_id_idx" ON "recent_views"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "recent_views_user_id_product_id_key" ON "recent_views"("user_id", "product_id");

-- CreateIndex
CREATE INDEX "audit_logs_entity_type_entity_id_created_at_idx" ON "audit_logs"("entity_type", "entity_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_actor_id_created_at_idx" ON "audit_logs"("actor_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_action_created_at_idx" ON "audit_logs"("action", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "feature_flags_key_key" ON "feature_flags"("key");

-- CreateIndex
CREATE INDEX "feature_flags_updated_by_id_idx" ON "feature_flags"("updated_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "system_settings_key_key" ON "system_settings"("key");

-- CreateIndex
CREATE INDEX "system_settings_updated_by_id_idx" ON "system_settings"("updated_by_id");

-- CreateIndex
CREATE INDEX "fx_rates_base_quote_effective_at_idx" ON "fx_rates"("base", "quote", "effective_at" DESC);

-- CreateIndex
CREATE INDEX "fx_rates_created_by_id_idx" ON "fx_rates"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "flag_rules_public_id_key" ON "flag_rules"("public_id");

-- CreateIndex
CREATE INDEX "flag_rules_created_by_id_idx" ON "flag_rules"("created_by_id");

-- CreateIndex
CREATE INDEX "supplier_flags_status_supplier_id_idx" ON "supplier_flags"("status", "supplier_id");

-- CreateIndex
CREATE INDEX "supplier_flags_supplier_id_idx" ON "supplier_flags"("supplier_id");

-- CreateIndex
CREATE INDEX "supplier_flags_rule_id_idx" ON "supplier_flags"("rule_id");

-- CreateIndex
CREATE INDEX "supplier_flags_resolved_by_id_idx" ON "supplier_flags"("resolved_by_id");

-- CreateIndex
CREATE INDEX "contact_messages_status_created_at_idx" ON "contact_messages"("status", "created_at");

-- CreateIndex
CREATE INDEX "email_outbox_status_created_at_idx" ON "email_outbox"("status", "created_at");

-- CreateIndex
CREATE INDEX "email_outbox_to_email_idx" ON "email_outbox"("to_email");

-- CreateIndex
CREATE UNIQUE INDEX "file_objects_storage_key_key" ON "file_objects"("storage_key");

-- CreateIndex
CREATE INDEX "file_objects_sha256_idx" ON "file_objects"("sha256");

-- CreateIndex
CREATE INDEX "file_objects_owner_id_idx" ON "file_objects"("owner_id");

-- CreateIndex
CREATE INDEX "supplier_bank_accounts_supplier_id_idx" ON "supplier_bank_accounts"("supplier_id");

-- CreateIndex
CREATE INDEX "supplier_bank_accounts_created_by_id_idx" ON "supplier_bank_accounts"("created_by_id");

-- CreateIndex
CREATE INDEX "impersonation_sessions_staff_id_started_at_idx" ON "impersonation_sessions"("staff_id", "started_at");

-- CreateIndex
CREATE INDEX "impersonation_sessions_target_id_started_at_idx" ON "impersonation_sessions"("target_id", "started_at");

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "two_factors" ADD CONSTRAINT "two_factors_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "buyer_companies" ADD CONSTRAINT "buyer_companies_contact_user_id_fkey" FOREIGN KEY ("contact_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_buyer_company_id_fkey" FOREIGN KEY ("buyer_company_id") REFERENCES "buyer_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_supplier_company_id_fkey" FOREIGN KEY ("supplier_company_id") REFERENCES "supplier_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_role_assignments" ADD CONSTRAINT "staff_role_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_role_assignments" ADD CONSTRAINT "staff_role_assignments_granted_by_id_fkey" FOREIGN KEY ("granted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_invites" ADD CONSTRAINT "team_invites_buyer_company_id_fkey" FOREIGN KEY ("buyer_company_id") REFERENCES "buyer_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_invites" ADD CONSTRAINT "team_invites_supplier_company_id_fkey" FOREIGN KEY ("supplier_company_id") REFERENCES "supplier_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "team_invites" ADD CONSTRAINT "team_invites_invited_by_id_fkey" FOREIGN KEY ("invited_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "category_attributes" ADD CONSTRAINT "category_attributes_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hs_codes" ADD CONSTRAINT "hs_codes_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "hs_codes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "category_hs_codes" ADD CONSTRAINT "category_hs_codes_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "category_hs_codes" ADD CONSTRAINT "category_hs_codes_hs_code_id_fkey" FOREIGN KEY ("hs_code_id") REFERENCES "hs_codes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier_companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_hs_code_id_fkey" FOREIGN KEY ("hs_code_id") REFERENCES "hs_codes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_revisions" ADD CONSTRAINT "product_revisions_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_revisions" ADD CONSTRAINT "product_revisions_submitted_by_id_fkey" FOREIGN KEY ("submitted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_revisions" ADD CONSTRAINT "product_revisions_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_file_object_id_fkey" FOREIGN KEY ("file_object_id") REFERENCES "file_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_items" ADD CONSTRAINT "collection_items_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "collections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_items" ADD CONSTRAINT "collection_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_buyer_company_id_fkey" FOREIGN KEY ("buyer_company_id") REFERENCES "buyer_companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier_companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_assigned_to_id_fkey" FOREIGN KEY ("assigned_to_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfqs" ADD CONSTRAINT "rfqs_buyer_company_id_fkey" FOREIGN KEY ("buyer_company_id") REFERENCES "buyer_companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfqs" ADD CONSTRAINT "rfqs_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfqs" ADD CONSTRAINT "rfqs_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfqs" ADD CONSTRAINT "rfqs_awarded_quotation_id_fkey" FOREIGN KEY ("awarded_quotation_id") REFERENCES "quotations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfq_invites" ADD CONSTRAINT "rfq_invites_rfq_id_fkey" FOREIGN KEY ("rfq_id") REFERENCES "rfqs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfq_invites" ADD CONSTRAINT "rfq_invites_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier_companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_buyer_company_id_fkey" FOREIGN KEY ("buyer_company_id") REFERENCES "buyer_companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_rfq_id_fkey" FOREIGN KEY ("rfq_id") REFERENCES "rfqs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_inquiry_id_fkey" FOREIGN KEY ("inquiry_id") REFERENCES "inquiries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_parent_quotation_id_fkey" FOREIGN KEY ("parent_quotation_id") REFERENCES "quotations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_buyer_company_id_fkey" FOREIGN KEY ("buyer_company_id") REFERENCES "buyer_companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier_companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "quotations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_cleared_by_id_fkey" FOREIGN KEY ("cleared_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier_companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_first_approved_by_id_fkey" FOREIGN KEY ("first_approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_second_approved_by_id_fkey" FOREIGN KEY ("second_approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlement_items" ADD CONSTRAINT "settlement_items_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "settlements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlement_items" ADD CONSTRAINT "settlement_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlement_items" ADD CONSTRAINT "settlement_items_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_file_object_id_fkey" FOREIGN KEY ("file_object_id") REFERENCES "file_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_issued_by_id_fkey" FOREIGN KEY ("issued_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_cases" ADD CONSTRAINT "verification_cases_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_cases" ADD CONSTRAINT "verification_cases_assigned_to_id_fkey" FOREIGN KEY ("assigned_to_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_cases" ADD CONSTRAINT "verification_cases_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_verification_case_id_fkey" FOREIGN KEY ("verification_case_id") REFERENCES "verification_cases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_file_object_id_fkey" FOREIGN KEY ("file_object_id") REFERENCES "file_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_opened_by_id_fkey" FOREIGN KEY ("opened_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_dispute_id_fkey" FOREIGN KEY ("dispute_id") REFERENCES "disputes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_file_object_id_fkey" FOREIGN KEY ("file_object_id") REFERENCES "file_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_buyer_company_id_fkey" FOREIGN KEY ("buyer_company_id") REFERENCES "buyer_companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_supplier_company_id_fkey" FOREIGN KEY ("supplier_company_id") REFERENCES "supplier_companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_messages" ADD CONSTRAINT "ticket_messages_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_messages" ADD CONSTRAINT "ticket_messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kb_articles" ADD CONSTRAINT "kb_articles_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_items" ADD CONSTRAINT "saved_items_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_searches" ADD CONSTRAINT "saved_searches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recent_views" ADD CONSTRAINT "recent_views_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recent_views" ADD CONSTRAINT "recent_views_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feature_flags" ADD CONSTRAINT "feature_flags_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "system_settings" ADD CONSTRAINT "system_settings_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fx_rates" ADD CONSTRAINT "fx_rates_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "flag_rules" ADD CONSTRAINT "flag_rules_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_flags" ADD CONSTRAINT "supplier_flags_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_flags" ADD CONSTRAINT "supplier_flags_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "flag_rules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_flags" ADD CONSTRAINT "supplier_flags_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "file_objects" ADD CONSTRAINT "file_objects_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_bank_accounts" ADD CONSTRAINT "supplier_bank_accounts_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_bank_accounts" ADD CONSTRAINT "supplier_bank_accounts_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "impersonation_sessions" ADD CONSTRAINT "impersonation_sessions_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "impersonation_sessions" ADD CONSTRAINT "impersonation_sessions_target_id_fkey" FOREIGN KEY ("target_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

