-- M5 Money, trust, support schema gaps S1–S10 (docs/reviews/M5/scope.md §6; T5-04; ADR-011 incl. its lane request
-- for settlements.fx_rate_to_usd / fx_rate_effective_at; CTO decisions D3, D5, D6, D8, D9, D12 of 3 Dec 2026).
-- Additive: new enums, nullable or defaulted columns, new tables, CHECKs and partial indexes. The one type change
-- (tickets.resolution_type text -> enum) converts in place. Existing rows are touched only by the backfills below.
--   S1 payments: on_hold_from_status, hold_source, hold_reason, held_by_id, held_at (ADR-011 item 3),
--      received_reference (PAY-04), refund_dispute_id (PAY-08), version
--   S2 settlements: failed_at, retry_count, version, fx_rate_to_usd + fx_rate_effective_at (ADR-011 item 5, B-15);
--      "a payment is in at most one settlement" (partial unique on settlement_items.payment_id, see below)
--   S3 disputes: assigned_at, investigation_started_at, info_requested_from/_at, escalated_at/_by_id/_to_id,
--      escalation_reason, decided_by_id, version; dispute_events timeline (D9)
--   S4 tickets: merged_into_id, linked_ticket_id, sla_at_risk_at, sla_breached_at, first_response_breached, version,
--      resolution_type enum (BR-TKT-04); ticket_events (D9); ticket_escalations (BR-TKT-07, B-96)
--   S5 ticket_channel + 'internal' (BR-TKT-12)
--   S6 canned_responses   S7 notification_templates
--   S8 custom_roles, custom_role_permissions, custom_role_assignments (BR-ADM-04, D12)
--   S9 flag-only: sla_policies (read-only BR-TKT-02 copy), escalation_rules (FF_SLA_ESCALATION_RULES),
--      support_agent_profiles (D-10), payment_receipts (B-19), invoices.due_at (B-98)
--   S10 upload purposes dispute_evidence, invoice_document, ticket_attachment: file_objects.purpose is free text, so no
--      DDL; the purposes and view keys live in packages/shared/src/uploads.ts (ADR-009 item 3 M5 amendment).
-- The one ALTER TYPE ... ADD VALUE (ticket_channel 'internal') is not used in this migration (PostgreSQL cannot use
-- an added value before commit).
-- CreateEnum
CREATE TYPE "payment_hold_source" AS ENUM ('finance', 'dispute');

-- CreateEnum
CREATE TYPE "dispute_event_kind" AS ENUM ('status_changed', 'assigned', 'priority_changed', 'info_requested', 'evidence_added', 'message_posted', 'refund_recorded', 'internal_note', 'escalated');

-- CreateEnum
CREATE TYPE "ticket_resolution_type" AS ENUM ('answered', 'fixed', 'escalated_resolved', 'duplicate', 'wont_fix');

-- CreateEnum
CREATE TYPE "ticket_event_kind" AS ENUM ('status_changed', 'assigned', 'priority_changed', 'replied', 'merged', 'linked', 'sla_at_risk', 'sla_breached', 'first_response_breached', 'internal_note', 'escalated', 'escalation_closed');

-- CreateEnum
CREATE TYPE "ticket_escalation_target" AS ENUM ('operations', 'finance', 'verification', 'disputes');

-- CreateEnum
CREATE TYPE "ticket_escalation_status" AS ENUM ('open', 'closed');

-- CreateEnum
CREATE TYPE "escalation_rule_trigger" AS ENUM ('sla_at_risk', 'sla_breached', 'open_for_hours');

-- CreateEnum
CREATE TYPE "escalation_rule_action" AS ENUM ('notify', 'reassign', 'escalate');

-- AlterEnum
ALTER TYPE "ticket_channel" ADD VALUE 'internal';

-- AlterTable
ALTER TABLE "disputes" ADD COLUMN     "assigned_at" TIMESTAMPTZ(3),
ADD COLUMN     "decided_by_id" UUID,
ADD COLUMN     "escalated_at" TIMESTAMPTZ(3),
ADD COLUMN     "escalated_by_id" UUID,
ADD COLUMN     "escalated_to_id" UUID,
ADD COLUMN     "escalation_reason" TEXT,
ADD COLUMN     "info_requested_at" TIMESTAMPTZ(3),
ADD COLUMN     "info_requested_from" "company_kind",
ADD COLUMN     "investigation_started_at" TIMESTAMPTZ(3),
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "due_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "held_at" TIMESTAMPTZ(3),
ADD COLUMN     "held_by_id" UUID,
ADD COLUMN     "hold_reason" TEXT,
ADD COLUMN     "hold_source" "payment_hold_source",
ADD COLUMN     "on_hold_from_status" "payment_status",
ADD COLUMN     "received_reference" TEXT,
ADD COLUMN     "refund_dispute_id" UUID,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "settlements" ADD COLUMN     "failed_at" TIMESTAMPTZ(3),
ADD COLUMN     "fx_rate_effective_at" TIMESTAMPTZ(3),
ADD COLUMN     "fx_rate_to_usd" DECIMAL(18,8) NOT NULL DEFAULT 1,
ADD COLUMN     "retry_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "tickets" ADD COLUMN     "first_response_breached" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "linked_ticket_id" UUID,
ADD COLUMN     "merged_into_id" UUID,
ADD COLUMN     "sla_at_risk_at" TIMESTAMPTZ(3),
ADD COLUMN     "sla_breached_at" TIMESTAMPTZ(3),
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable (hand-edited: Prisma emits DROP + ADD; convert in place so existing text values are kept). Labels of
-- BR-TKT-04 in either spelling map to the enum; anything else (none exists: no code wrote the column before M5)
-- becomes NULL.
ALTER TABLE "tickets" ALTER COLUMN "resolution_type" TYPE "ticket_resolution_type" USING (
  CASE regexp_replace(lower(btrim("resolution_type")), '[^a-z]+', '_', 'g')
    WHEN 'answered' THEN 'answered'
    WHEN 'fixed' THEN 'fixed'
    WHEN 'escalated_resolved' THEN 'escalated_resolved'
    WHEN 'duplicate' THEN 'duplicate'
    WHEN 'won_t_fix' THEN 'wont_fix'
    WHEN 'wont_fix' THEN 'wont_fix'
    ELSE NULL
  END
)::"ticket_resolution_type";

-- CreateTable
CREATE TABLE "dispute_events" (
    "id" UUID NOT NULL,
    "dispute_id" UUID NOT NULL,
    "kind" "dispute_event_kind" NOT NULL,
    "from_status" "dispute_status",
    "to_status" "dispute_status",
    "actor_kind" "order_event_actor" NOT NULL,
    "actor_id" UUID,
    "actor_company_id" UUID,
    "visibility" "order_event_visibility" NOT NULL DEFAULT 'parties',
    "note" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dispute_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ticket_events" (
    "id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "kind" "ticket_event_kind" NOT NULL,
    "from_status" "ticket_status",
    "to_status" "ticket_status",
    "actor_kind" "order_event_actor" NOT NULL,
    "actor_id" UUID,
    "actor_company_id" UUID,
    "visibility" "order_event_visibility" NOT NULL DEFAULT 'parties',
    "note" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ticket_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ticket_escalations" (
    "id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "target_team" "ticket_escalation_target" NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "ticket_escalation_status" NOT NULL DEFAULT 'open',
    "created_by_id" UUID,
    "closed_at" TIMESTAMPTZ(3),
    "closed_by_id" UUID,
    "close_note" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ticket_escalations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "canned_responses" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "category" TEXT,
    "status" "kb_status" NOT NULL DEFAULT 'draft',
    "author_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "canned_responses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_templates" (
    "id" UUID NOT NULL,
    "event_key" TEXT NOT NULL,
    "channel" "notification_channel" NOT NULL,
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notification_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "custom_roles" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "custom_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "custom_role_permissions" (
    "id" UUID NOT NULL,
    "custom_role_id" UUID NOT NULL,
    "permission_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "custom_role_permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "custom_role_assignments" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "custom_role_id" UUID NOT NULL,
    "granted_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "custom_role_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sla_policies" (
    "id" UUID NOT NULL,
    "priority" "ticket_priority" NOT NULL,
    "first_response_minutes" INTEGER NOT NULL,
    "resolution_minutes" INTEGER,
    "resolution_business_days" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sla_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "escalation_rules" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "trigger" "escalation_rule_trigger" NOT NULL,
    "threshold_percent" INTEGER,
    "open_for_hours" INTEGER,
    "priorities" "ticket_priority"[] DEFAULT ARRAY[]::"ticket_priority"[],
    "category" TEXT,
    "action" "escalation_rule_action" NOT NULL,
    "notify_roles" "staff_role"[] DEFAULT ARRAY[]::"staff_role"[],
    "target_team" "ticket_escalation_target",
    "raise_priority" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "escalation_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_agent_profiles" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "queues" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "max_load" INTEGER,
    "available" BOOLEAN NOT NULL DEFAULT true,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "support_agent_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_receipts" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "issued_at" TIMESTAMPTZ(3) NOT NULL,
    "file_object_id" UUID,
    "issued_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payment_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "dispute_events_dispute_id_occurred_at_id_idx" ON "dispute_events"("dispute_id", "occurred_at", "id");

-- CreateIndex
CREATE INDEX "dispute_events_actor_id_idx" ON "dispute_events"("actor_id");

-- CreateIndex
CREATE INDEX "dispute_events_kind_occurred_at_idx" ON "dispute_events"("kind", "occurred_at");

-- CreateIndex
CREATE INDEX "ticket_events_ticket_id_occurred_at_id_idx" ON "ticket_events"("ticket_id", "occurred_at", "id");

-- CreateIndex
CREATE INDEX "ticket_events_actor_id_idx" ON "ticket_events"("actor_id");

-- CreateIndex
CREATE INDEX "ticket_events_kind_occurred_at_idx" ON "ticket_events"("kind", "occurred_at");

-- CreateIndex
CREATE INDEX "ticket_escalations_ticket_id_created_at_idx" ON "ticket_escalations"("ticket_id", "created_at");

-- CreateIndex
CREATE INDEX "ticket_escalations_target_team_status_created_at_idx" ON "ticket_escalations"("target_team", "status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "ticket_escalations_created_by_id_idx" ON "ticket_escalations"("created_by_id");

-- CreateIndex
CREATE INDEX "ticket_escalations_closed_by_id_idx" ON "ticket_escalations"("closed_by_id");

-- CreateIndex
CREATE INDEX "canned_responses_status_category_idx" ON "canned_responses"("status", "category");

-- CreateIndex
CREATE INDEX "canned_responses_author_id_idx" ON "canned_responses"("author_id");

-- CreateIndex
CREATE INDEX "notification_templates_updated_by_id_idx" ON "notification_templates"("updated_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_templates_event_key_channel_key" ON "notification_templates"("event_key", "channel");

-- CreateIndex
CREATE INDEX "custom_roles_created_by_id_idx" ON "custom_roles"("created_by_id");

-- CreateIndex
CREATE INDEX "custom_roles_updated_by_id_idx" ON "custom_roles"("updated_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "custom_role_permissions_custom_role_id_permission_key_key" ON "custom_role_permissions"("custom_role_id", "permission_key");

-- CreateIndex
CREATE INDEX "custom_role_assignments_custom_role_id_idx" ON "custom_role_assignments"("custom_role_id");

-- CreateIndex
CREATE INDEX "custom_role_assignments_granted_by_id_idx" ON "custom_role_assignments"("granted_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "custom_role_assignments_user_id_custom_role_id_key" ON "custom_role_assignments"("user_id", "custom_role_id");

-- CreateIndex
CREATE UNIQUE INDEX "sla_policies_priority_key" ON "sla_policies"("priority");

-- CreateIndex
CREATE INDEX "escalation_rules_enabled_position_idx" ON "escalation_rules"("enabled", "position");

-- CreateIndex
CREATE INDEX "escalation_rules_created_by_id_idx" ON "escalation_rules"("created_by_id");

-- CreateIndex
CREATE INDEX "escalation_rules_updated_by_id_idx" ON "escalation_rules"("updated_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "support_agent_profiles_user_id_key" ON "support_agent_profiles"("user_id");

-- CreateIndex
CREATE INDEX "support_agent_profiles_updated_by_id_idx" ON "support_agent_profiles"("updated_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_receipts_number_key" ON "payment_receipts"("number");

-- CreateIndex
CREATE INDEX "payment_receipts_payment_id_issued_at_idx" ON "payment_receipts"("payment_id", "issued_at");

-- CreateIndex
CREATE INDEX "payment_receipts_file_object_id_idx" ON "payment_receipts"("file_object_id");

-- CreateIndex
CREATE INDEX "payment_receipts_issued_by_id_idx" ON "payment_receipts"("issued_by_id");

-- CreateIndex
CREATE INDEX "disputes_status_created_at_idx" ON "disputes"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "disputes_created_at_idx" ON "disputes"("created_at" DESC);

-- CreateIndex
CREATE INDEX "disputes_escalated_by_id_idx" ON "disputes"("escalated_by_id");

-- CreateIndex
CREATE INDEX "disputes_escalated_to_id_idx" ON "disputes"("escalated_to_id");

-- CreateIndex
CREATE INDEX "disputes_decided_by_id_idx" ON "disputes"("decided_by_id");

-- CreateIndex
CREATE INDEX "invoices_issued_at_idx" ON "invoices"("issued_at" DESC);

-- CreateIndex
CREATE INDEX "payments_held_by_id_idx" ON "payments"("held_by_id");

-- CreateIndex
CREATE INDEX "payments_refund_dispute_id_idx" ON "payments"("refund_dispute_id");

-- CreateIndex
CREATE INDEX "settlements_status_created_at_idx" ON "settlements"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "settlements_created_at_idx" ON "settlements"("created_at" DESC);

-- CreateIndex
CREATE INDEX "tickets_status_updated_at_idx" ON "tickets"("status", "updated_at" DESC);

-- CreateIndex
CREATE INDEX "tickets_category_status_idx" ON "tickets"("category", "status");

-- CreateIndex
CREATE INDEX "tickets_merged_into_id_idx" ON "tickets"("merged_into_id");

-- CreateIndex
CREATE INDEX "tickets_linked_ticket_id_idx" ON "tickets"("linked_ticket_id");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_held_by_id_fkey" FOREIGN KEY ("held_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_refund_dispute_id_fkey" FOREIGN KEY ("refund_dispute_id") REFERENCES "disputes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_escalated_by_id_fkey" FOREIGN KEY ("escalated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_escalated_to_id_fkey" FOREIGN KEY ("escalated_to_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_merged_into_id_fkey" FOREIGN KEY ("merged_into_id") REFERENCES "tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_linked_ticket_id_fkey" FOREIGN KEY ("linked_ticket_id") REFERENCES "tickets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispute_events" ADD CONSTRAINT "dispute_events_dispute_id_fkey" FOREIGN KEY ("dispute_id") REFERENCES "disputes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispute_events" ADD CONSTRAINT "dispute_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_events" ADD CONSTRAINT "ticket_events_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_events" ADD CONSTRAINT "ticket_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_escalations" ADD CONSTRAINT "ticket_escalations_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_escalations" ADD CONSTRAINT "ticket_escalations_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket_escalations" ADD CONSTRAINT "ticket_escalations_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "canned_responses" ADD CONSTRAINT "canned_responses_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_templates" ADD CONSTRAINT "notification_templates_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_roles" ADD CONSTRAINT "custom_roles_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_roles" ADD CONSTRAINT "custom_roles_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_role_permissions" ADD CONSTRAINT "custom_role_permissions_custom_role_id_fkey" FOREIGN KEY ("custom_role_id") REFERENCES "custom_roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_role_assignments" ADD CONSTRAINT "custom_role_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_role_assignments" ADD CONSTRAINT "custom_role_assignments_custom_role_id_fkey" FOREIGN KEY ("custom_role_id") REFERENCES "custom_roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_role_assignments" ADD CONSTRAINT "custom_role_assignments_granted_by_id_fkey" FOREIGN KEY ("granted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "escalation_rules" ADD CONSTRAINT "escalation_rules_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "escalation_rules" ADD CONSTRAINT "escalation_rules_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_agent_profiles" ADD CONSTRAINT "support_agent_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_agent_profiles" ADD CONSTRAINT "support_agent_profiles_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_receipts" ADD CONSTRAINT "payment_receipts_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_receipts" ADD CONSTRAINT "payment_receipts_file_object_id_fkey" FOREIGN KEY ("file_object_id") REFERENCES "file_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_receipts" ADD CONSTRAINT "payment_receipts_issued_by_id_fkey" FOREIGN KEY ("issued_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;



-- ---------------------------------------------------------------------------------------------
-- Backfills (before the CHECKs that depend on them). Idempotent: each only fills NULLs.
-- ---------------------------------------------------------------------------------------------
-- S1 (ADR-011 item 3): a payment already On Hold gets the hold state the M5 service needs to release it. Prior status:
-- pending_clearance when the clearance clock was already set (only set on entering Pending Clearance), else
-- received (hold is only allowed from those two). Source: dispute when the order has an open dispute, else
-- finance with the explicit marker below instead of an invented reason. Hold time = last update (best known).
UPDATE "payments" p SET
  "on_hold_from_status" = CASE WHEN p."clearance_eligible_at" IS NOT NULL THEN 'pending_clearance'::"payment_status" ELSE 'received'::"payment_status" END,
  "hold_source" = CASE WHEN o."has_open_dispute" THEN 'dispute'::"payment_hold_source" ELSE 'finance'::"payment_hold_source" END,
  "hold_reason" = CASE WHEN o."has_open_dispute" THEN NULL ELSE 'Not recorded (held before M5)' END,
  "held_at" = p."updated_at"
FROM "orders" o
WHERE o."id" = p."order_id" AND p."status" = 'on_hold' AND p."on_hold_from_status" IS NULL;
-- S2: a settlement already Failed gets failed_at = last update; a non-USD settlement gets the rate implied by its
-- stored amounts (net_usd_minor / net_minor) and its creation time as the rate time, so the frozen bar is unchanged.
UPDATE "settlements" SET "failed_at" = "updated_at" WHERE "status" = 'failed' AND "failed_at" IS NULL;
UPDATE "settlements" SET
  "fx_rate_to_usd" = CASE WHEN "net_minor" > 0 THEN round("net_usd_minor"::numeric / "net_minor", 8) ELSE 1 END,
  "fx_rate_effective_at" = "created_at"
WHERE "currency" <> 'USD' AND "fx_rate_effective_at" IS NULL;
-- S3: disputes past Open get their workflow stamps from the last update (best known), as M4 did for orders.
UPDATE "disputes" SET "assigned_at" = "updated_at" WHERE "owner_id" IS NOT NULL AND "assigned_at" IS NULL;
UPDATE "disputes" SET "investigation_started_at" = "updated_at"
WHERE "status" <> 'open' AND "investigation_started_at" IS NULL;

-- ---------------------------------------------------------------------------------------------
-- Constraints (not expressible in schema.prisma).
-- ---------------------------------------------------------------------------------------------
-- S1 (ADR-011 item 3, CTO D3): the hold state exists exactly while On Hold, from Received or Pending Clearance only;
-- a Finance hold has a reason (PAY-06); a dispute hold may have none. A refund linked to a dispute is a recorded
-- refund. Non-blank references.
ALTER TABLE "payments" ADD CONSTRAINT "payments_hold_ck" CHECK (
  "version" >= 1
  AND ("status" = 'on_hold') = ("on_hold_from_status" IS NOT NULL)
  AND ("status" = 'on_hold') = ("hold_source" IS NOT NULL)
  AND ("status" = 'on_hold') = ("held_at" IS NOT NULL)
  AND ("on_hold_from_status" IS NULL OR "on_hold_from_status" IN ('received', 'pending_clearance'))
  AND ("held_by_id" IS NULL OR "status" = 'on_hold')
  AND ("hold_reason" IS NULL OR ("status" = 'on_hold' AND btrim("hold_reason") <> '' AND char_length("hold_reason") <= 2000))
  AND ("hold_source" IS DISTINCT FROM 'finance' OR "hold_reason" IS NOT NULL)
  AND ("received_reference" IS NULL OR (btrim("received_reference") <> '' AND char_length("received_reference") <= 200))
  AND ("refund_dispute_id" IS NULL OR "refunded_amount_minor" > 0)
);

-- S2 (ADR-011 item 5, BR-FIN-02/03/04): approved before leaving Scheduled (first_approved_at: timestamps survive a
-- user deletion, the *_by_id columns are SET NULL); Paid has its time and reference (STL-05); Failed has its time
-- and reason (STL-06); USD settlements carry rate 1 and net_usd_minor = net_minor; other currencies record the time
-- of the fx_rates row used. Named to sort after settlements_second_approval_ck (CHECKs report in name order), so a
-- two-person violation is reported as such.
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_state_ck" CHECK (
  "version" >= 1
  AND "retry_count" >= 0
  AND "fx_rate_to_usd" > 0
  AND ("status" = 'scheduled' OR "first_approved_at" IS NOT NULL)
  AND ("first_approved_by_id" IS NULL OR "first_approved_at" IS NOT NULL)
  AND ("second_approved_by_id" IS NULL OR "second_approved_at" IS NOT NULL)
  AND ("second_approved_at" IS NULL OR "first_approved_at" IS NOT NULL)
  AND ("status" <> 'paid' OR ("paid_at" IS NOT NULL AND btrim(COALESCE("payout_reference", '')) <> ''))
  AND ("status" <> 'failed' OR ("failed_at" IS NOT NULL AND btrim(COALESCE("failed_reason", '')) <> ''))
  AND ("currency" <> 'USD' OR ("fx_rate_to_usd" = 1 AND "net_usd_minor" = "net_minor"))
  AND ("currency" = 'USD' OR "fx_rate_effective_at" IS NOT NULL)
);

-- S3 (06 §12, BR-DSP-08/09, ADR-011 item 8): the party asked for information is set exactly while Waiting for
-- Information; escalation fields go together (non-status update, scope §5 M4); Resolved / Closed carry a decision
-- (BR-DSP-09) and their times; a refund decision carries a positive refund amount (CTO D7). refund ≤ order total is
-- checked by the service (cross-table).
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_m5_ck" CHECK (
  "version" >= 1
  AND ("status" = 'waiting_info') = ("info_requested_from" IS NOT NULL)
  AND ("info_requested_from" IS NULL) = ("info_requested_at" IS NULL)
  AND ("escalated_by_id" IS NULL OR "escalated_at" IS NOT NULL)
  AND ("escalated_to_id" IS NULL OR "escalated_at" IS NOT NULL)
  AND ("escalated_at" IS NULL) = ("escalation_reason" IS NULL)
  AND ("escalation_reason" IS NULL OR (btrim("escalation_reason") <> '' AND char_length("escalation_reason") <= 2000))
  AND ("status" NOT IN ('resolved', 'closed') OR ("decision" IS NOT NULL AND "resolved_at" IS NOT NULL))
  AND ("status" <> 'closed' OR "closed_at" IS NOT NULL)
  AND ("decided_by_id" IS NULL OR "decision" IS NOT NULL)
  AND ("decision" IS NULL OR "decision" NOT IN ('full_refund', 'partial_refund') OR COALESCE("refund_amount_minor", 0) > 0)
  AND ("resolution_notes" IS NULL OR btrim("resolution_notes") <> '')
);

-- S4 (BR-TKT-04, BR-TKT-06, scope §5 M9): Resolved needs a resolution type and summary; a merged ticket is Closed as
-- duplicate and never points at itself; a linked ticket is another ticket; the first-response breach needs a due
-- time. ('internal' is not referenced here: an enum value added in this migration cannot be used before commit.)
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_m5_ck" CHECK (
  "version" >= 1
  AND ("status" <> 'resolved' OR ("resolution_type" IS NOT NULL AND btrim(COALESCE("resolution_summary", '')) <> ''))
  AND ("merged_into_id" IS NULL OR ("merged_into_id" <> "id" AND "status" = 'closed' AND "resolution_type" IS NOT DISTINCT FROM 'duplicate'))
  AND ("linked_ticket_id" IS NULL OR "linked_ticket_id" <> "id")
  AND (NOT "first_response_breached" OR "first_response_due" IS NOT NULL)
);

-- S3 / S4 timelines (D9), same rules as order_events_ck: a status entry has a target that differs from the source
-- (the opening entry has no source); other kinds carry no status; the system has no user; staff and system act for
-- no company; staff-only kinds are staff-visible; notes are non-blank and at most 2,000 characters.
ALTER TABLE "dispute_events" ADD CONSTRAINT "dispute_events_ck" CHECK (
  ("kind" <> 'status_changed' OR ("to_status" IS NOT NULL AND "from_status" IS DISTINCT FROM "to_status"))
  AND ("kind" = 'status_changed' OR ("from_status" IS NULL AND "to_status" IS NULL))
  AND ("actor_kind" <> 'system' OR "actor_id" IS NULL)
  AND ("actor_kind" IN ('buyer', 'supplier') OR "actor_company_id" IS NULL)
  AND ("kind" NOT IN ('internal_note', 'escalated') OR "visibility" = 'staff')
  AND ("kind" <> 'internal_note' OR "note" IS NOT NULL)
  AND ("note" IS NULL OR (btrim("note") <> '' AND char_length("note") <= 2000))
  AND jsonb_typeof("metadata") = 'object'
);
ALTER TABLE "ticket_events" ADD CONSTRAINT "ticket_events_ck" CHECK (
  ("kind" <> 'status_changed' OR ("to_status" IS NOT NULL AND "from_status" IS DISTINCT FROM "to_status"))
  AND ("kind" = 'status_changed' OR ("from_status" IS NULL AND "to_status" IS NULL))
  AND ("actor_kind" <> 'system' OR "actor_id" IS NULL)
  AND ("actor_kind" IN ('buyer', 'supplier') OR "actor_company_id" IS NULL)
  AND ("kind" NOT IN ('internal_note', 'escalated', 'escalation_closed') OR "visibility" = 'staff')
  AND ("kind" NOT IN ('sla_at_risk', 'sla_breached', 'first_response_breached') OR "actor_kind" = 'system')
  AND ("kind" <> 'internal_note' OR "note" IS NOT NULL)
  AND ("note" IS NULL OR (btrim("note") <> '' AND char_length("note") <= 2000))
  AND jsonb_typeof("metadata") = 'object'
);

-- S4 (BR-TKT-07): an escalation has a reason; it is closed exactly when closed_at is set, with a note (BR-TKT-19).
ALTER TABLE "ticket_escalations" ADD CONSTRAINT "ticket_escalations_ck" CHECK (
  "version" >= 1
  AND btrim("reason") <> '' AND char_length("reason") <= 2000
  AND ("status" = 'closed') = ("closed_at" IS NOT NULL)
  AND ("closed_by_id" IS NULL OR "closed_at" IS NOT NULL)
  AND ("status" <> 'closed' OR btrim(COALESCE("close_note", '')) <> '')
  AND ("close_note" IS NULL OR char_length("close_note") <= 2000)
);

-- S6: non-blank title (≤ 200) and body.
ALTER TABLE "canned_responses" ADD CONSTRAINT "canned_responses_ck" CHECK (
  btrim("title") <> '' AND char_length("title") <= 200 AND btrim("body") <> ''
  AND ("category" IS NULL OR btrim("category") <> '')
);

-- S7: event keys are registry keys (dotted snake case); an e-mail template has a subject.
ALTER TABLE "notification_templates" ADD CONSTRAINT "notification_templates_ck" CHECK (
  "event_key" ~ '^[a-z][a-z_]*(\.[a-z][a-z_]*)+$'
  AND btrim("body") <> ''
  AND ("channel" <> 'email' OR btrim(COALESCE("subject", '')) <> '')
  AND ("subject" IS NULL OR btrim("subject") <> '')
);

-- S8 (BR-ADM-04, ADR-011 item 11): non-blank names, unique ignoring case; only staff-workspace keys, never
-- admin.users.impersonate (CLAUDE.md: Super Admin and Support only, which are system roles).
ALTER TABLE "custom_roles" ADD CONSTRAINT "custom_roles_ck" CHECK (
  "version" >= 1 AND btrim("name") <> '' AND char_length("name") <= 80
);
CREATE UNIQUE INDEX "custom_roles_name_uq" ON "custom_roles" (lower(btrim("name")));
ALTER TABLE "custom_role_permissions" ADD CONSTRAINT "custom_role_permissions_key_ck" CHECK (
  "permission_key" ~ '^(admin|support|console)\.[a-z][a-z_]*(\.[a-z][a-z_]*)*$'
  AND "permission_key" <> 'admin.users.impersonate'
);

-- S9: BR-TKT-02 shape (resolution in clock minutes or business days, exactly one); rule fields per trigger and
-- action (WF-081); positive agent load; receipts with positive amounts and an ISO currency; due date after issue.
ALTER TABLE "sla_policies" ADD CONSTRAINT "sla_policies_ck" CHECK (
  "first_response_minutes" > 0
  AND num_nonnulls("resolution_minutes", "resolution_business_days") = 1
  AND ("resolution_minutes" IS NULL OR "resolution_minutes" > 0)
  AND ("resolution_business_days" IS NULL OR "resolution_business_days" > 0)
);
ALTER TABLE "escalation_rules" ADD CONSTRAINT "escalation_rules_ck" CHECK (
  btrim("name") <> '' AND char_length("name") <= 120 AND "position" >= 0
  AND ("trigger" = 'sla_at_risk') = ("threshold_percent" IS NOT NULL)
  AND ("threshold_percent" IS NULL OR "threshold_percent" BETWEEN 1 AND 99)
  AND ("trigger" = 'open_for_hours') = ("open_for_hours" IS NOT NULL)
  AND ("open_for_hours" IS NULL OR "open_for_hours" > 0)
  AND ("action" <> 'notify' OR COALESCE(cardinality("notify_roles"), 0) > 0)
  AND ("action" = 'escalate') = ("target_team" IS NOT NULL)
  AND ("category" IS NULL OR btrim("category") <> '')
);
ALTER TABLE "support_agent_profiles" ADD CONSTRAINT "support_agent_profiles_ck" CHECK ("max_load" IS NULL OR "max_load" > 0);
ALTER TABLE "payment_receipts" ADD CONSTRAINT "payment_receipts_ck" CHECK (
  "amount_minor" > 0 AND "currency" ~ '^[A-Z]{3}$' AND btrim("number") <> ''
);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_due_ck" CHECK ("due_at" IS NULL OR "due_at" >= "issued_at");

-- ---------------------------------------------------------------------------------------------
-- One-live-row rules (partial unique indexes).
-- ---------------------------------------------------------------------------------------------
-- S2 (BR-FIN-02/03, ADR-011 item 5): a payment is in at most one settlement. Scope S2 says "non-failed", but ADR-011
-- item 5 keeps the payments of a Failed settlement in it until STL-07 retries it (Failed -> Processing), so a Failed
-- settlement is still live for its payments; a payment in a failed batch therefore cannot join a second batch (two
-- live batches after the retry would pay it twice). Partial (payment_id NOT NULL) so schema.prisma keeps
-- `settlementItems SettlementItem[]`.
CREATE UNIQUE INDEX "settlement_items_one_per_payment_uq" ON "settlement_items" ("payment_id") WHERE "payment_id" IS NOT NULL;
-- S4: no "one open escalation per ticket and team" index: BR-TKT-07 sets no such limit.

-- ---------------------------------------------------------------------------------------------
-- Partial and expression indexes for the M5 queues, jobs and filters.
-- ---------------------------------------------------------------------------------------------
-- WF-071 holds tab / Finance Exceptions (ADR-011 item 3): held payments by hold time.
CREATE INDEX "payments_on_hold_idx" ON "payments" ("held_at" DESC) WHERE "status" = 'on_hold';
-- has_open_dispute recompute on resolve / close (ADR-011 item 3): open disputes of an order.
CREATE INDEX "disputes_live_by_order_idx" ON "disputes" ("order_id") WHERE "status" IN ('open', 'investigating', 'waiting_info');
-- CRON-08 (BR-DSP-10): Resolved disputes by resolution time.
CREATE INDEX "disputes_resolved_due_idx" ON "disputes" ("resolved_at") WHERE "status" = 'resolved';
-- WF-072 escalated filter.
CREATE INDEX "disputes_escalated_idx" ON "disputes" ("escalated_at" DESC) WHERE "escalated_at" IS NOT NULL;
-- Parties' timelines (visibility = parties).
CREATE INDEX "dispute_events_parties_idx" ON "dispute_events" ("dispute_id", "occurred_at", "id") WHERE "visibility" = 'parties';
CREATE INDEX "ticket_events_parties_idx" ON "ticket_events" ("ticket_id", "occurred_at", "id") WHERE "visibility" = 'parties';
-- WF-077 "Unassigned" saved view.
CREATE INDEX "tickets_unassigned_idx" ON "tickets" ("created_at" DESC) WHERE "status" = 'open' AND "assignee_id" IS NULL;
-- CRON-07: Resolved tickets for the 5-day auto-close; live tickets by due time for the SLA stamps.
CREATE INDEX "tickets_resolved_due_idx" ON "tickets" ("resolved_at") WHERE "status" = 'resolved';
CREATE INDEX "tickets_sla_live_idx" ON "tickets" ("resolution_due") WHERE "status" IN ('open', 'assigned') AND "sla_breached_at" IS NULL;
CREATE INDEX "tickets_first_response_live_idx" ON "tickets" ("first_response_due")
  WHERE "first_responded_at" IS NULL AND NOT "first_response_breached" AND "status" IN ('open', 'assigned');
-- WF-074 audit search by entity ID (06 §13 "entity" filter, e.g. ORD-24018).
CREATE INDEX "audit_logs_entity_public_id_idx" ON "audit_logs" ("entity_public_id", "created_at" DESC) WHERE "entity_public_id" IS NOT NULL;
-- B-98 (FF_INVOICE_STATUS) aging buckets.
CREATE INDEX "invoices_due_idx" ON "invoices" ("due_at") WHERE "due_at" IS NOT NULL;
-- KB-07 / KB-08: live canned responses.
CREATE INDEX "canned_responses_live_idx" ON "canned_responses" ("status", "title") WHERE "deleted_at" IS NULL;
