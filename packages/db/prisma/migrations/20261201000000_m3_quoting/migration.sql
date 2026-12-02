-- M3 Quoting schema gaps S1–S9 (docs/reviews/M3/scope.md §5; T3-04; CTO decisions D2, D3 of 1 Dec 2026).
-- Additive only: new enums/values, nullable or defaulted columns, new tables, CHECKs and partial indexes.
-- No existing row is deleted or rewritten except the S5 backfill at the end (derived from existing messages).
--   S1 quotation_templates (FF_QUOTATION_TEMPLATES, proposed)      S2 rfq_dismissals, unique (rfq, supplier)
--   S3 rfqs.sample_required, version (ADR-005), cancel_reason, source_inquiry_id
--   S4 quotations.reject_reason, reject_note, withdraw_reason, revision_request_fields, decided_by_id,
--      edit_version (ADR-005 token for draft edits; `version` stays the revision number)
--   S5 inquiries.first_replied_at, closed_at, closed_by_id; held_at + hold_flag_hit_id on inquiries, rfqs and
--      messages (ADR-008 §8: hold is a mark, not a status; set only with FF_TRADE_HOLD on, B-70)
--   S6 flag_target + 'quotation' (D3 targets rfq/quotation/message); manual trade flags in flag_hits
--      (reason_code, created_by_id); case assignment/escalation in trade_cases (one row per inquiry/RFQ/quotation)
--   S7 trade_notes (staff notes on inquiry/RFQ/quotation, ATRD-10); internal_notes unchanged
--   S8 saved_replies (FF_SAVED_REPLIES, proposed)                  S9 thread_type + 'quotation' (FF_RFQ_MESSAGES)
-- D2 (order created on accept, Pending Supplier Acceptance): orders/order_items already carry every field
-- (quotation_id, acceptance_deadline, payment_terms, fx_rate_to_usd, minor units, ship_to) and
-- orders_one_live_per_quotation (v1_rules) makes a double accept produce one live order. No order change here.
-- ADR-008 §7 revision snapshots: quotations.public_id may also be `<head QT id>-v<n>` on a snapshot row
-- (parent_quotation_id set); head rows keep the `QT-<n>` counter format. No QT counter value is used by a snapshot.
-- The new enum values are not referenced in this migration (PostgreSQL cannot use them before commit).
-- CreateEnum
CREATE TYPE "trade_flag_reason" AS ENUM ('spam', 'off_platform_payment', 'abusive');

-- AlterEnum
ALTER TYPE "flag_target" ADD VALUE 'quotation';

-- AlterEnum
ALTER TYPE "thread_type" ADD VALUE 'quotation';

-- AlterTable
ALTER TABLE "flag_hits" ADD COLUMN     "created_by_id" UUID,
ADD COLUMN     "reason_code" "trade_flag_reason";

-- AlterTable
ALTER TABLE "inquiries" ADD COLUMN     "closed_at" TIMESTAMPTZ(3),
ADD COLUMN     "closed_by_id" UUID,
ADD COLUMN     "first_replied_at" TIMESTAMPTZ(3),
ADD COLUMN     "held_at" TIMESTAMPTZ(3),
ADD COLUMN     "hold_flag_hit_id" UUID;

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "held_at" TIMESTAMPTZ(3),
ADD COLUMN     "hold_flag_hit_id" UUID;

-- AlterTable
ALTER TABLE "quotations" ADD COLUMN     "decided_by_id" UUID,
ADD COLUMN     "edit_version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "reject_note" TEXT,
ADD COLUMN     "reject_reason" TEXT,
ADD COLUMN     "revision_request_fields" TEXT[],
ADD COLUMN     "withdraw_reason" TEXT;

-- AlterTable
ALTER TABLE "rfqs" ADD COLUMN     "cancel_reason" TEXT,
ADD COLUMN     "held_at" TIMESTAMPTZ(3),
ADD COLUMN     "hold_flag_hit_id" UUID,
ADD COLUMN     "sample_required" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "source_inquiry_id" UUID,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "quotation_templates" (
    "id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "terms" JSONB NOT NULL DEFAULT '{}',
    "created_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "quotation_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rfq_dismissals" (
    "id" UUID NOT NULL,
    "rfq_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "user_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rfq_dismissals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saved_replies" (
    "id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "created_by_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "saved_replies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trade_cases" (
    "id" UUID NOT NULL,
    "inquiry_id" UUID,
    "rfq_id" UUID,
    "quotation_id" UUID,
    "assigned_to_id" UUID,
    "assigned_at" TIMESTAMPTZ(3),
    "escalated_at" TIMESTAMPTZ(3),
    "escalated_by_id" UUID,
    "escalation_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "trade_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trade_notes" (
    "id" UUID NOT NULL,
    "inquiry_id" UUID,
    "rfq_id" UUID,
    "quotation_id" UUID,
    "author_id" UUID,
    "author_role" TEXT,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "trade_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "quotation_templates_supplier_id_updated_at_idx" ON "quotation_templates"("supplier_id", "updated_at");

-- CreateIndex
CREATE INDEX "quotation_templates_created_by_id_idx" ON "quotation_templates"("created_by_id");

-- CreateIndex
CREATE INDEX "rfq_dismissals_supplier_id_created_at_idx" ON "rfq_dismissals"("supplier_id", "created_at");

-- CreateIndex
CREATE INDEX "rfq_dismissals_user_id_idx" ON "rfq_dismissals"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "rfq_dismissals_rfq_id_supplier_id_key" ON "rfq_dismissals"("rfq_id", "supplier_id");

-- CreateIndex
CREATE INDEX "saved_replies_supplier_id_created_at_idx" ON "saved_replies"("supplier_id", "created_at");

-- CreateIndex
CREATE INDEX "saved_replies_created_by_id_idx" ON "saved_replies"("created_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "trade_cases_inquiry_id_key" ON "trade_cases"("inquiry_id");

-- CreateIndex
CREATE UNIQUE INDEX "trade_cases_rfq_id_key" ON "trade_cases"("rfq_id");

-- CreateIndex
CREATE UNIQUE INDEX "trade_cases_quotation_id_key" ON "trade_cases"("quotation_id");

-- CreateIndex
CREATE INDEX "trade_cases_assigned_to_id_idx" ON "trade_cases"("assigned_to_id");

-- CreateIndex
CREATE INDEX "trade_cases_escalated_by_id_idx" ON "trade_cases"("escalated_by_id");

-- CreateIndex
CREATE INDEX "trade_cases_escalated_at_idx" ON "trade_cases"("escalated_at");

-- CreateIndex
CREATE INDEX "trade_notes_inquiry_id_created_at_idx" ON "trade_notes"("inquiry_id", "created_at");

-- CreateIndex
CREATE INDEX "trade_notes_rfq_id_created_at_idx" ON "trade_notes"("rfq_id", "created_at");

-- CreateIndex
CREATE INDEX "trade_notes_quotation_id_created_at_idx" ON "trade_notes"("quotation_id", "created_at");

-- CreateIndex
CREATE INDEX "trade_notes_author_id_idx" ON "trade_notes"("author_id");

-- CreateIndex
CREATE INDEX "flag_hits_created_by_id_idx" ON "flag_hits"("created_by_id");

-- CreateIndex
CREATE INDEX "inquiries_closed_by_id_idx" ON "inquiries"("closed_by_id");

-- CreateIndex
CREATE INDEX "inquiries_hold_flag_hit_id_idx" ON "inquiries"("hold_flag_hit_id");

-- CreateIndex
CREATE INDEX "messages_hold_flag_hit_id_idx" ON "messages"("hold_flag_hit_id");

-- CreateIndex
CREATE INDEX "quotations_decided_by_id_idx" ON "quotations"("decided_by_id");

-- CreateIndex
CREATE INDEX "rfqs_source_inquiry_id_idx" ON "rfqs"("source_inquiry_id");

-- CreateIndex
CREATE INDEX "rfqs_hold_flag_hit_id_idx" ON "rfqs"("hold_flag_hit_id");

-- AddForeignKey
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_hold_flag_hit_id_fkey" FOREIGN KEY ("hold_flag_hit_id") REFERENCES "flag_hits"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_hold_flag_hit_id_fkey" FOREIGN KEY ("hold_flag_hit_id") REFERENCES "flag_hits"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfqs" ADD CONSTRAINT "rfqs_source_inquiry_id_fkey" FOREIGN KEY ("source_inquiry_id") REFERENCES "inquiries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfqs" ADD CONSTRAINT "rfqs_hold_flag_hit_id_fkey" FOREIGN KEY ("hold_flag_hit_id") REFERENCES "flag_hits"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "flag_hits" ADD CONSTRAINT "flag_hits_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotation_templates" ADD CONSTRAINT "quotation_templates_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quotation_templates" ADD CONSTRAINT "quotation_templates_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfq_dismissals" ADD CONSTRAINT "rfq_dismissals_rfq_id_fkey" FOREIGN KEY ("rfq_id") REFERENCES "rfqs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfq_dismissals" ADD CONSTRAINT "rfq_dismissals_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfq_dismissals" ADD CONSTRAINT "rfq_dismissals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_replies" ADD CONSTRAINT "saved_replies_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_replies" ADD CONSTRAINT "saved_replies_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_cases" ADD CONSTRAINT "trade_cases_inquiry_id_fkey" FOREIGN KEY ("inquiry_id") REFERENCES "inquiries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_cases" ADD CONSTRAINT "trade_cases_rfq_id_fkey" FOREIGN KEY ("rfq_id") REFERENCES "rfqs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_cases" ADD CONSTRAINT "trade_cases_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "quotations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_cases" ADD CONSTRAINT "trade_cases_assigned_to_id_fkey" FOREIGN KEY ("assigned_to_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_cases" ADD CONSTRAINT "trade_cases_escalated_by_id_fkey" FOREIGN KEY ("escalated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_notes" ADD CONSTRAINT "trade_notes_inquiry_id_fkey" FOREIGN KEY ("inquiry_id") REFERENCES "inquiries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_notes" ADD CONSTRAINT "trade_notes_rfq_id_fkey" FOREIGN KEY ("rfq_id") REFERENCES "rfqs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_notes" ADD CONSTRAINT "trade_notes_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "quotations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_notes" ADD CONSTRAINT "trade_notes_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------
-- Constraints (not expressible in schema.prisma).
-- ---------------------------------------------------------------------------------------------
ALTER TABLE "rfqs" ADD CONSTRAINT "rfqs_m3_ck" CHECK (
  "version" >= 1
  AND ("cancel_reason" IS NULL OR btrim("cancel_reason") <> '')
);
-- BR-QT-04: a withdrawn quotation carries a reason. edit_version is a positive counter.
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_m3_ck" CHECK (
  "edit_version" >= 1
  AND ("withdraw_reason" IS NULL OR btrim("withdraw_reason") <> '')
  AND ("reject_reason" IS NULL OR btrim("reject_reason") <> '')
);
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_withdraw_reason_ck" CHECK ("status" <> 'withdrawn' OR "withdraw_reason" IS NOT NULL);
-- ADR-008 §7: head rows use the QT counter format; snapshot rows use `QT-<n>-v<version>`.
ALTER TABLE "quotations" DROP CONSTRAINT "quotations_public_id_fmt";
ALTER TABLE "quotations" ADD CONSTRAINT "quotations_public_id_fmt" CHECK (
  ("parent_quotation_id" IS NULL AND "public_id" ~ '^QT-[0-9]{4,}$')
  OR ("parent_quotation_id" IS NOT NULL AND "public_id" ~ '^QT-[0-9]{4,}-v[0-9]+$' AND "public_id" LIKE '%-v' || "version"::text)
);
-- A hold mark has a time; the flag hit link is optional (the hit may be deleted later, ON DELETE SET NULL).
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_hold_ck" CHECK ("hold_flag_hit_id" IS NULL OR "held_at" IS NOT NULL);
ALTER TABLE "rfqs" ADD CONSTRAINT "rfqs_hold_ck" CHECK ("hold_flag_hit_id" IS NULL OR "held_at" IS NOT NULL);
ALTER TABLE "messages" ADD CONSTRAINT "messages_hold_ck" CHECK ("hold_flag_hit_id" IS NULL OR "held_at" IS NOT NULL);
-- A close actor implies a close time.
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_closed_ck" CHECK ("closed_by_id" IS NULL OR "closed_at" IS NOT NULL);
-- Manual trade flag: no rule, a reason code; a rule hit never carries a reason code. created_by_id may become NULL
-- later (user deleted, ON DELETE SET NULL), so it is not required to stay set.
ALTER TABLE "flag_hits" ADD CONSTRAINT "flag_hits_manual_ck" CHECK (
  ("reason_code" IS NULL OR "rule_id" IS NULL)
  AND ("created_by_id" IS NULL OR ("rule_id" IS NULL AND "reason_code" IS NOT NULL))
);
-- Exactly one target per trade case / trade note.
ALTER TABLE "trade_cases" ADD CONSTRAINT "trade_cases_target_ck" CHECK (
  num_nonnulls("inquiry_id", "rfq_id", "quotation_id") = 1
  AND ("escalated_by_id" IS NULL OR "escalated_at" IS NOT NULL)
  AND ("assigned_to_id" IS NULL OR "assigned_at" IS NOT NULL)
);
ALTER TABLE "trade_notes" ADD CONSTRAINT "trade_notes_target_ck" CHECK (
  num_nonnulls("inquiry_id", "rfq_id", "quotation_id") = 1 AND btrim("body") <> ''
);
ALTER TABLE "quotation_templates" ADD CONSTRAINT "quotation_templates_ck" CHECK (btrim("name") <> '' AND "version" >= 1);
ALTER TABLE "saved_replies" ADD CONSTRAINT "saved_replies_ck" CHECK (btrim("body") <> '' AND "version" >= 1);

-- ---------------------------------------------------------------------------------------------
-- Partial indexes for the WF-067 monitoring signals and the D3 hold lookup.
-- ---------------------------------------------------------------------------------------------
-- BR-INQ-12: inquiries without a supplier reply (age filter > 48 h applied by the query).
CREATE INDEX "inquiries_unanswered_idx" ON "inquiries" ("created_at") WHERE "first_replied_at" IS NULL AND "deleted_at" IS NULL;
-- BR-RFQ-14: published RFQs with 0 quotes (age filter > 72 h applied by the query).
CREATE INDEX "rfqs_zero_quotes_idx" ON "rfqs" ("published_at") WHERE "status" = 'published' AND "quote_count" = 0 AND "deleted_at" IS NULL;
-- ADR-008 §8 / B-70: WF-067 "held" queue (FF_TRADE_HOLD only).
CREATE INDEX "inquiries_held_idx" ON "inquiries" ("held_at") WHERE "held_at" IS NOT NULL;
CREATE INDEX "rfqs_held_idx" ON "rfqs" ("held_at") WHERE "held_at" IS NOT NULL;
CREATE INDEX "messages_held_idx" ON "messages" ("held_at") WHERE "held_at" IS NOT NULL;
-- ADR-008 §7: lists, counts, jobs and accept read head rows only.
CREATE INDEX "quotations_head_rfq_status_idx" ON "quotations" ("rfq_id", "status") WHERE "parent_quotation_id" IS NULL;
CREATE INDEX "quotations_head_supplier_status_idx" ON "quotations" ("supplier_id", "status") WHERE "parent_quotation_id" IS NULL;
-- One snapshot per (head, version).
CREATE UNIQUE INDEX "quotations_snapshot_version_uq" ON "quotations" ("parent_quotation_id", "version") WHERE "parent_quotation_id" IS NOT NULL;
-- WF-067 flagged filter: open manual and rule flags by target.
CREATE INDEX "flag_hits_open_target_idx" ON "flag_hits" ("target_type", "created_at" DESC) WHERE "status" = 'open';

-- ---------------------------------------------------------------------------------------------
-- S5 backfill (recorded reason: without it every pre-M3 inquiry that already has a supplier reply would show up as
-- "unanswered > 48 h"). first_replied_at = earliest non-internal, non-deleted message on the inquiry thread whose
-- sender is a member of the inquiry's supplier company. closed_at for already-closed inquiries = updated_at (best
-- known time; the actor is unknown and stays NULL). Idempotent: only fills NULLs.
-- ---------------------------------------------------------------------------------------------
UPDATE "inquiries" i
SET "first_replied_at" = r."first_at"
FROM (
  SELECT m."thread_id" AS "inquiry_id", min(m."created_at") AS "first_at"
  FROM "messages" m
  JOIN "inquiries" iq ON iq."id" = m."thread_id"
  JOIN "memberships" ms ON ms."user_id" = m."sender_id" AND ms."supplier_company_id" = iq."supplier_id"
  WHERE m."thread_type" = 'inquiry' AND NOT m."is_internal" AND m."deleted_at" IS NULL
  GROUP BY m."thread_id"
) r
WHERE i."id" = r."inquiry_id" AND i."first_replied_at" IS NULL;

UPDATE "inquiries" SET "closed_at" = "updated_at" WHERE "status" = 'closed' AND "closed_at" IS NULL;
