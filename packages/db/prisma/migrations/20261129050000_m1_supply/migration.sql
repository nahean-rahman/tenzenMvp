-- M1 Supply side (docs/reviews/M1/scope.md §4, gaps S1-S18; ADR-005).
-- Forward-only. Generated with `prisma migrate diff` from schema.prisma, then edited by hand:
--   * category_status is renamed in place instead of Prisma's type swap;
--   * CHECK constraints, partial indexes and the staging backfill are appended at the end.
-- New enum values are not used anywhere in this file (PostgreSQL forbids using a value added in the same transaction).

-- CreateEnum
CREATE TYPE "flag_action" AS ENUM ('flag', 'hold', 'warn');

-- CreateEnum
CREATE TYPE "appeal_status" AS ENUM ('submitted', 'approved', 'rejected');

-- CreateEnum
CREATE TYPE "product_import_status" AS ENUM ('validating', 'validated', 'importing', 'completed', 'failed', 'cancelled');

-- CreateEnum
CREATE TYPE "consent_kind" AS ENUM ('supplier_agreement', 'prohibited_items', 'data_processing');

-- AlterEnum: spec 06 §7 says Active / Archived. Rename in place (keeps every row; no type swap).
ALTER TYPE "category_status" RENAME VALUE 'inactive' TO 'archived';

-- AlterEnum
ALTER TYPE "document_kind" ADD VALUE 'spec_sheet';
ALTER TYPE "document_kind" ADD VALUE 'test_report';
ALTER TYPE "document_kind" ADD VALUE 'catalog';
ALTER TYPE "document_kind" ADD VALUE 'brochure';

-- AlterEnum
ALTER TYPE "document_owner_type" ADD VALUE 'product';

-- AlterEnum
ALTER TYPE "flag_target" ADD VALUE 'buyer';
ALTER TYPE "flag_target" ADD VALUE 'message';

-- AlterTable
ALTER TABLE "categories" ADD COLUMN     "archived_at" TIMESTAMPTZ(3),
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "flag_rules" ADD COLUMN     "action" "flag_action" NOT NULL DEFAULT 'flag',
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "hs_codes" ADD COLUMN     "duty_notes_eu" TEXT,
ADD COLUMN     "duty_notes_us" TEXT;

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "archived_at" TIMESTAMPTZ(3),
ADD COLUMN     "archived_from_status" "product_status",
ADD COLUMN     "keywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "product_import_id" UUID,
ADD COLUMN     "sku" TEXT,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "supplier_companies" ADD COLUMN     "area" TEXT,
ADD COLUMN     "contact_designation" TEXT,
ADD COLUMN     "contact_email" TEXT,
ADD COLUMN     "contact_name" TEXT,
ADD COLUMN     "contact_phone" TEXT,
ADD COLUMN     "contact_whatsapp" TEXT,
ADD COLUMN     "machinery" TEXT,
ADD COLUMN     "main_products" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "onboarding_completed_at" TIMESTAMPTZ(3),
ADD COLUMN     "onboarding_step" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "postcode" TEXT,
ADD COLUMN     "production_lines" INTEGER,
ADD COLUMN     "registration_no" TEXT,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "team_invites" ADD COLUMN     "accepted_by_id" UUID,
ADD COLUMN     "last_sent_at" TIMESTAMPTZ(3),
ADD COLUMN     "send_count" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "staff_role" "staff_role",
ALTER COLUMN "company_kind" DROP NOT NULL,
ALTER COLUMN "role" DROP NOT NULL;

-- AlterTable
ALTER TABLE "verification_cases" ADD COLUMN     "escalated_to_id" UUID,
ADD COLUMN     "escalation_reason" TEXT,
ADD COLUMN     "info_request_message" TEXT,
ADD COLUMN     "info_request_template" TEXT,
ADD COLUMN     "info_requested_at" TIMESTAMPTZ(3),
ADD COLUMN     "level_granted" "verification_level",
ADD COLUMN     "pending_changes" JSONB,
ADD COLUMN     "resubmission_note" TEXT,
ADD COLUMN     "resubmitted_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "flag_hits" (
    "id" UUID NOT NULL,
    "rule_id" UUID,
    "target_type" "flag_target" NOT NULL,
    "target_id" UUID NOT NULL,
    "product_id" UUID,
    "product_revision_id" UUID,
    "supplier_id" UUID,
    "action" "flag_action" NOT NULL DEFAULT 'flag',
    "severity" "flag_severity" NOT NULL DEFAULT 'medium',
    "reason" TEXT NOT NULL,
    "matched" TEXT,
    "details" JSONB,
    "status" "flag_status" NOT NULL DEFAULT 'open',
    "resolved_by_id" UUID,
    "resolved_at" TIMESTAMPTZ(3),
    "resolution_note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "flag_hits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "internal_notes" (
    "id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "verification_case_id" UUID,
    "author_id" UUID,
    "author_role" TEXT,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "internal_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation_appeals" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "product_revision_id" UUID,
    "reason" TEXT NOT NULL,
    "attachment_file_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "status" "appeal_status" NOT NULL DEFAULT 'submitted',
    "submitted_by_id" UUID,
    "submitted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decision_due_at" TIMESTAMPTZ(3),
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_reason_code" TEXT,
    "decision_note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "moderation_appeals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_imports" (
    "id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "uploaded_by_id" UUID,
    "file_object_id" UUID,
    "file_name" TEXT NOT NULL,
    "status" "product_import_status" NOT NULL DEFAULT 'validating',
    "row_count" INTEGER NOT NULL DEFAULT 0,
    "valid_count" INTEGER NOT NULL DEFAULT 0,
    "error_count" INTEGER NOT NULL DEFAULT 0,
    "warning_count" INTEGER NOT NULL DEFAULT 0,
    "imported_count" INTEGER NOT NULL DEFAULT 0,
    "issues" JSONB NOT NULL DEFAULT '[]',
    "staged_rows" JSONB,
    "validated_at" TIMESTAMPTZ(3),
    "committed_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "failure_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "product_imports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_consents" (
    "id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "kind" "consent_kind" NOT NULL,
    "policy_version" TEXT NOT NULL,
    "accepted_by_id" UUID,
    "accepted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_consents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "flag_hits_rule_id_created_at_idx" ON "flag_hits"("rule_id", "created_at");

-- CreateIndex
CREATE INDEX "flag_hits_target_type_target_id_status_idx" ON "flag_hits"("target_type", "target_id", "status");

-- CreateIndex
CREATE INDEX "flag_hits_product_id_status_idx" ON "flag_hits"("product_id", "status");

-- CreateIndex
CREATE INDEX "flag_hits_product_revision_id_idx" ON "flag_hits"("product_revision_id");

-- CreateIndex
CREATE INDEX "flag_hits_supplier_id_status_idx" ON "flag_hits"("supplier_id", "status");

-- CreateIndex
CREATE INDEX "flag_hits_resolved_by_id_idx" ON "flag_hits"("resolved_by_id");

-- CreateIndex
CREATE INDEX "flag_hits_status_created_at_idx" ON "flag_hits"("status", "created_at");

-- CreateIndex
CREATE INDEX "internal_notes_supplier_id_created_at_idx" ON "internal_notes"("supplier_id", "created_at");

-- CreateIndex
CREATE INDEX "internal_notes_verification_case_id_created_at_idx" ON "internal_notes"("verification_case_id", "created_at");

-- CreateIndex
CREATE INDEX "internal_notes_author_id_idx" ON "internal_notes"("author_id");

-- CreateIndex
CREATE INDEX "moderation_appeals_status_submitted_at_idx" ON "moderation_appeals"("status", "submitted_at");

-- CreateIndex
CREATE INDEX "moderation_appeals_product_id_created_at_idx" ON "moderation_appeals"("product_id", "created_at");

-- CreateIndex
CREATE INDEX "moderation_appeals_supplier_id_status_idx" ON "moderation_appeals"("supplier_id", "status");

-- CreateIndex
CREATE INDEX "moderation_appeals_product_revision_id_idx" ON "moderation_appeals"("product_revision_id");

-- CreateIndex
CREATE INDEX "moderation_appeals_submitted_by_id_idx" ON "moderation_appeals"("submitted_by_id");

-- CreateIndex
CREATE INDEX "moderation_appeals_decided_by_id_idx" ON "moderation_appeals"("decided_by_id");

-- CreateIndex
CREATE INDEX "product_imports_supplier_id_created_at_idx" ON "product_imports"("supplier_id", "created_at");

-- CreateIndex
CREATE INDEX "product_imports_uploaded_by_id_idx" ON "product_imports"("uploaded_by_id");

-- CreateIndex
CREATE INDEX "product_imports_file_object_id_idx" ON "product_imports"("file_object_id");

-- CreateIndex
CREATE INDEX "product_imports_status_idx" ON "product_imports"("status");

-- CreateIndex
CREATE INDEX "supplier_consents_accepted_by_id_idx" ON "supplier_consents"("accepted_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_consents_supplier_id_kind_policy_version_key" ON "supplier_consents"("supplier_id", "kind", "policy_version");

-- CreateIndex
CREATE INDEX "categories_status_idx" ON "categories"("status");

-- CreateIndex
CREATE INDEX "documents_status_expires_at_idx" ON "documents"("status", "expires_at");

-- CreateIndex
CREATE INDEX "flag_rules_target_enabled_idx" ON "flag_rules"("target", "enabled");

-- CreateIndex
CREATE INDEX "products_supplier_id_sku_idx" ON "products"("supplier_id", "sku");

-- CreateIndex
CREATE INDEX "products_keywords_idx" ON "products" USING GIN ("keywords");

-- CreateIndex
CREATE INDEX "products_product_import_id_idx" ON "products"("product_import_id");

-- CreateIndex
CREATE INDEX "staff_role_assignments_role_idx" ON "staff_role_assignments"("role");

-- CreateIndex
CREATE INDEX "supplier_companies_created_at_idx" ON "supplier_companies"("created_at");

-- CreateIndex
CREATE INDEX "team_invites_accepted_by_id_idx" ON "team_invites"("accepted_by_id");

-- CreateIndex
CREATE INDEX "team_invites_status_expires_at_idx" ON "team_invites"("status", "expires_at");

-- CreateIndex
CREATE INDEX "users_created_at_idx" ON "users"("created_at");

-- CreateIndex
CREATE INDEX "verification_cases_escalated_to_id_status_idx" ON "verification_cases"("escalated_to_id", "status");

-- CreateIndex
CREATE INDEX "verification_cases_supplier_id_status_idx" ON "verification_cases"("supplier_id", "status");

-- AddForeignKey
ALTER TABLE "team_invites" ADD CONSTRAINT "team_invites_accepted_by_id_fkey" FOREIGN KEY ("accepted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_product_import_id_fkey" FOREIGN KEY ("product_import_id") REFERENCES "product_imports"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_cases" ADD CONSTRAINT "verification_cases_escalated_to_id_fkey" FOREIGN KEY ("escalated_to_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "flag_hits" ADD CONSTRAINT "flag_hits_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "flag_rules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "flag_hits" ADD CONSTRAINT "flag_hits_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "flag_hits" ADD CONSTRAINT "flag_hits_product_revision_id_fkey" FOREIGN KEY ("product_revision_id") REFERENCES "product_revisions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "flag_hits" ADD CONSTRAINT "flag_hits_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "flag_hits" ADD CONSTRAINT "flag_hits_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "internal_notes" ADD CONSTRAINT "internal_notes_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "internal_notes" ADD CONSTRAINT "internal_notes_verification_case_id_fkey" FOREIGN KEY ("verification_case_id") REFERENCES "verification_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "internal_notes" ADD CONSTRAINT "internal_notes_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_appeals" ADD CONSTRAINT "moderation_appeals_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_appeals" ADD CONSTRAINT "moderation_appeals_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_appeals" ADD CONSTRAINT "moderation_appeals_product_revision_id_fkey" FOREIGN KEY ("product_revision_id") REFERENCES "product_revisions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_appeals" ADD CONSTRAINT "moderation_appeals_submitted_by_id_fkey" FOREIGN KEY ("submitted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_appeals" ADD CONSTRAINT "moderation_appeals_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_imports" ADD CONSTRAINT "product_imports_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_imports" ADD CONSTRAINT "product_imports_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_imports" ADD CONSTRAINT "product_imports_file_object_id_fkey" FOREIGN KEY ("file_object_id") REFERENCES "file_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_consents" ADD CONSTRAINT "supplier_consents_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_consents" ADD CONSTRAINT "supplier_consents_accepted_by_id_fkey" FOREIGN KEY ("accepted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- =============================================================================================
-- Hand-written rules (Prisma cannot express these).
-- =============================================================================================

-- Optimistic concurrency tokens (ADR-005): start at 1 and only grow.
ALTER TABLE "supplier_companies" ADD CONSTRAINT "supplier_companies_version_ck" CHECK ("version" >= 1);
ALTER TABLE "products"           ADD CONSTRAINT "products_version_ck"           CHECK ("version" >= 1);
ALTER TABLE "categories"         ADD CONSTRAINT "categories_version_ck"         CHECK ("version" >= 1);
ALTER TABLE "flag_rules"         ADD CONSTRAINT "flag_rules_version_ck"         CHECK ("version" >= 1);

-- Supplier onboarding and factory fields (05 §1, §3).
ALTER TABLE "supplier_companies" ADD CONSTRAINT "supplier_companies_m1_ck" CHECK (
  "onboarding_step" >= 1
  AND ("production_lines" IS NULL OR "production_lines" >= 0)
  AND ("contact_email" IS NULL OR "contact_email" = lower("contact_email"))
);

-- Category status Active / Archived: archived_at is set exactly while archived.
ALTER TABLE "categories" ADD CONSTRAINT "categories_archived_ck" CHECK (("status" = 'archived') = ("archived_at" IS NOT NULL));

-- Product archive memory (B-39): only while archived, and only from a status that may be archived (08 §F:
-- Draft, Approved, Rejected, Changes Requested).
ALTER TABLE "products" ADD CONSTRAINT "products_archived_ck" CHECK (
  ("archived_from_status" IS NULL OR "status" = 'archived')
  AND ("archived_from_status" IS NULL OR "archived_from_status" IN ('draft', 'approved', 'rejected', 'changes_requested'))
  AND ("archived_at" IS NULL OR "status" = 'archived')
);

-- Team invites now hold two shapes: a company invite (buyer or supplier, membership role) or a staff invite
-- (no company, staff role; M-8). NULL-safe: every branch tests IS [NOT] NULL explicitly.
ALTER TABLE "team_invites" DROP CONSTRAINT "team_invites_kind_ck";
ALTER TABLE "team_invites" ADD CONSTRAINT "team_invites_kind_ck" CHECK (
  ("company_kind" = 'buyer' AND "buyer_company_id" IS NOT NULL AND "supplier_company_id" IS NULL
     AND "role" IS NOT NULL AND "role" IN ('owner', 'manager', 'viewer') AND "staff_role" IS NULL)
  OR ("company_kind" = 'supplier' AND "supplier_company_id" IS NOT NULL AND "buyer_company_id" IS NULL
     AND "role" IS NOT NULL AND "staff_role" IS NULL)
  OR ("company_kind" IS NULL AND "buyer_company_id" IS NULL AND "supplier_company_id" IS NULL
     AND "role" IS NULL AND "staff_role" IS NOT NULL)
);
ALTER TABLE "team_invites" ADD CONSTRAINT "team_invites_state_ck" CHECK (
  "email" = lower("email")
  AND "send_count" >= 1
  AND ("status" <> 'accepted' OR "accepted_at" IS NOT NULL)
  AND ("status" <> 'revoked' OR "revoked_at" IS NOT NULL)
);

-- Flag hits: the FK column matches the polymorphic target for the two FK-backed targets.
ALTER TABLE "flag_hits" ADD CONSTRAINT "flag_hits_target_ck" CHECK (
  ("product_id" IS NULL OR ("target_type" = 'product' AND "product_id" = "target_id"))
  AND ("target_type" <> 'product' OR "product_id" IS NOT NULL)
  AND ("supplier_id" IS NULL OR "target_type" = 'supplier' OR "target_type" = 'product')
  AND ("target_type" <> 'supplier' OR "supplier_id" = "target_id")
  AND ("product_revision_id" IS NULL OR "target_type" = 'product')
);
ALTER TABLE "flag_hits" ADD CONSTRAINT "flag_hits_resolution_ck" CHECK (("status" = 'open') = ("resolved_at" IS NULL));

-- Appeals: decided exactly when not `submitted`; a reason is required.
ALTER TABLE "moderation_appeals" ADD CONSTRAINT "moderation_appeals_ck" CHECK (
  btrim("reason") <> ''
  AND (("status" = 'submitted') = ("decided_at" IS NULL))
);

-- Internal notes are never empty.
ALTER TABLE "internal_notes" ADD CONSTRAINT "internal_notes_body_ck" CHECK (btrim("body") <> '');

-- CSV import counters.
ALTER TABLE "product_imports" ADD CONSTRAINT "product_imports_counts_ck" CHECK (
  "row_count" >= 0 AND "valid_count" >= 0 AND "error_count" >= 0 AND "warning_count" >= 0 AND "imported_count" >= 0
  AND "valid_count" <= "row_count" AND "imported_count" <= "valid_count"
);

ALTER TABLE "supplier_consents" ADD CONSTRAINT "supplier_consents_version_ck" CHECK (btrim("policy_version") <> '');

-- Partial indexes for M1 queues and sweeps.
-- AUSR-11 staff invitation list (WF-059).
CREATE INDEX "team_invites_staff_idx" ON "team_invites" ("status", "created_at" DESC) WHERE "company_kind" IS NULL;
-- CRON-01 document expiry sweep and the WF-085 "Expiring docs" tab.
CREATE INDEX "documents_expiry_sweep_idx" ON "documents" ("expires_at") WHERE "status" IN ('approved', 'expiring') AND "deleted_at" IS NULL;
-- WF-085 verification queue: open cases by age.
CREATE INDEX "verification_cases_open_idx" ON "verification_cases" ("submitted_at")
  WHERE "status" IN ('submitted', 'in_review', 'info_requested', 'resubmitted', 'escalated');
-- WF-063 moderation queue: open product hits per product.
CREATE INDEX "flag_hits_open_product_idx" ON "flag_hits" ("product_id", "severity") WHERE "status" = 'open' AND "product_id" IS NOT NULL;

-- Backfill: every supplier that exists before M1 was seeded complete (M0 has no supplier onboarding), so it has
-- finished onboarding. Idempotent.
UPDATE "supplier_companies" SET "onboarding_completed_at" = "created_at" WHERE "onboarding_completed_at" IS NULL;
