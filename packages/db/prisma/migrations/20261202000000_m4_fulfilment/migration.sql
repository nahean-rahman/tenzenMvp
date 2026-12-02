-- M4 Orders and fulfilment schema gaps S1–S10 (docs/reviews/M4/scope.md §6; T4-04; CTO decisions D1, D3, D4, D8 of
-- 2 Dec 2026). Additive: new enums, nullable or defaulted columns, new tables, CHECKs and partial indexes.
-- Existing rows are only touched by the backfills at the end (each one explained there).
--   S1 orders: inquiry_id (SINQ-08, D7), version (ADR-005, ORD-02), reject_reason/_at/_by_id, cancelled_by_id,
--      processing_started_at, ready_at, shipped_at, deadline_extended_at/_by_id/_reason, on_hold_at,
--      delivery_condition + delivery_photo_file_id (BR-ORD-14), deleted_at (Draft delete, BR-ORD-25),
--      auto_confirm_due_at + (status, auto_confirm_due_at) index for CRON-05 (ADR-010 item 6)
--   S2 order_events: order timeline (D8, shape of ADR-010 item 5), written with the audit row; audit_logs unchanged
--   S3 payments.created_reason + "one D1 tracking record per order" (partial unique, FF_PAYMENT_INSTALMENTS off)
--   S4 Ops order flags: flag_hits.order_id + order_flag_type (choice: extend flag_hits, as M3 S6 did)
--   S5 trade_notes.order_id / shipment_id (AORD-11, ASHP-04)
--   S6 carriers + shipments.carrier_id (CARR-01; rows come from the seed)
--   S7 shipments: vessel, version, delayed_at, tracking_added_at, exception_reason/_set_at/_set_by_id,
--      delivery_evidence_file_ids, last_*_reminder_at per side; "one shipment per order" (FF_MULTI_SHIPMENT off);
--      shipment_event_source + 'system' (ADR-010 item 1: shipment delivered by the buyer's confirmation)
--   S8 documents: label, version, supersedes_id, locked, unlocked_at/_by_id, unlock_reason (B-85)
--   S9 shipment_exceptions (EXC-, FF_SHIPMENT_INCIDENTS, ships empty)
--   S10 upload purposes: file_objects.purpose is free text, so the two new purposes (order_message_attachment,
--      delivery_evidence) and the view keys need no DDL; they live in packages/shared/src/uploads.ts.
-- The one ALTER TYPE ... ADD VALUE (shipment_event_source 'system') is not used in this migration; every other enum
-- value used below belongs to a type created here (PostgreSQL cannot use an added value before commit).
-- CreateEnum
CREATE TYPE "payment_created_reason" AS ENUM ('order_accepted', 'instalment', 'finance_manual');

-- CreateEnum
CREATE TYPE "order_event_kind" AS ENUM ('status_changed', 'delivery_confirmed', 'auto_confirmed', 'shipment_created', 'shipment_status', 'shipment_delayed', 'tracking_added', 'document_uploaded', 'progress_note', 'deadline_extended', 'deadline_warning', 'reminder_sent', 'payment_status', 'flag_set', 'flag_cleared', 'staff_note', 'nudge');

-- CreateEnum
CREATE TYPE "order_event_visibility" AS ENUM ('parties', 'staff');

-- CreateEnum
CREATE TYPE "order_event_actor" AS ENUM ('buyer', 'supplier', 'staff', 'system');

-- CreateEnum
CREATE TYPE "order_flag_type" AS ENUM ('late_acceptance', 'production_delay', 'shipment_delayed', 'document_missing', 'payment_exception', 'supplier_suspended', 'delivery_issue');

-- CreateEnum
CREATE TYPE "shipment_exception_status" AS ENUM ('open', 'resolved');

-- AlterEnum
ALTER TYPE "shipment_event_source" ADD VALUE 'system';

-- DropIndex
DROP INDEX "order_items_order_id_idx";

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "label" TEXT,
ADD COLUMN     "locked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "supersedes_id" UUID,
ADD COLUMN     "unlock_reason" TEXT,
ADD COLUMN     "unlocked_at" TIMESTAMPTZ(3),
ADD COLUMN     "unlocked_by_id" UUID,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "flag_hits" ADD COLUMN     "order_flag_type" "order_flag_type",
ADD COLUMN     "order_id" UUID;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "auto_confirm_due_at" TIMESTAMPTZ(3),
ADD COLUMN     "cancelled_by_id" UUID,
ADD COLUMN     "deadline_extended_at" TIMESTAMPTZ(3),
ADD COLUMN     "deadline_extended_by_id" UUID,
ADD COLUMN     "deadline_extended_reason" TEXT,
ADD COLUMN     "deleted_at" TIMESTAMPTZ(3),
ADD COLUMN     "delivery_condition" "delivery_condition",
ADD COLUMN     "delivery_photo_file_id" UUID,
ADD COLUMN     "inquiry_id" UUID,
ADD COLUMN     "on_hold_at" TIMESTAMPTZ(3),
ADD COLUMN     "processing_started_at" TIMESTAMPTZ(3),
ADD COLUMN     "ready_at" TIMESTAMPTZ(3),
ADD COLUMN     "reject_reason" TEXT,
ADD COLUMN     "rejected_at" TIMESTAMPTZ(3),
ADD COLUMN     "rejected_by_id" UUID,
ADD COLUMN     "shipped_at" TIMESTAMPTZ(3),
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "created_reason" "payment_created_reason" NOT NULL DEFAULT 'order_accepted';

-- AlterTable
ALTER TABLE "shipments" ADD COLUMN     "carrier_id" UUID,
ADD COLUMN     "delayed_at" TIMESTAMPTZ(3),
ADD COLUMN     "delivery_evidence_file_ids" UUID[] DEFAULT ARRAY[]::UUID[],
ADD COLUMN     "exception_reason" TEXT,
ADD COLUMN     "exception_set_at" TIMESTAMPTZ(3),
ADD COLUMN     "exception_set_by_id" UUID,
ADD COLUMN     "last_buyer_reminder_at" TIMESTAMPTZ(3),
ADD COLUMN     "last_staff_nudge_at" TIMESTAMPTZ(3),
ADD COLUMN     "last_supplier_reminder_at" TIMESTAMPTZ(3),
ADD COLUMN     "tracking_added_at" TIMESTAMPTZ(3),
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "vessel" TEXT;

-- AlterTable
ALTER TABLE "trade_notes" ADD COLUMN     "order_id" UUID,
ADD COLUMN     "shipment_id" UUID;

-- CreateTable
CREATE TABLE "order_events" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "shipment_id" UUID,
    "kind" "order_event_kind" NOT NULL,
    "from_status" "order_status",
    "to_status" "order_status",
    "actor_kind" "order_event_actor" NOT NULL,
    "actor_id" UUID,
    "actor_company_id" UUID,
    "visibility" "order_event_visibility" NOT NULL DEFAULT 'parties',
    "note" TEXT,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "carriers" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "modes" "shipment_method"[] DEFAULT ARRAY[]::"shipment_method"[],
    "tracking_url_template" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "carriers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipment_exceptions" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL DEFAULT next_public_id('EXC'::text),
    "shipment_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "severity" "flag_severity" NOT NULL DEFAULT 'medium',
    "description" TEXT NOT NULL,
    "status" "shipment_exception_status" NOT NULL DEFAULT 'open',
    "evidence_file_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "opened_by_id" UUID,
    "resolved_at" TIMESTAMPTZ(3),
    "resolved_by_id" UUID,
    "resolution_note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "shipment_exceptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "order_events_order_id_occurred_at_id_idx" ON "order_events"("order_id", "occurred_at", "id");

-- CreateIndex
CREATE INDEX "order_events_shipment_id_occurred_at_idx" ON "order_events"("shipment_id", "occurred_at");

-- CreateIndex
CREATE INDEX "order_events_actor_id_idx" ON "order_events"("actor_id");

-- CreateIndex
CREATE INDEX "order_events_kind_occurred_at_idx" ON "order_events"("kind", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "carriers_code_key" ON "carriers"("code");

-- CreateIndex
CREATE INDEX "carriers_active_position_idx" ON "carriers"("active", "position");

-- CreateIndex
CREATE UNIQUE INDEX "shipment_exceptions_public_id_key" ON "shipment_exceptions"("public_id");

-- CreateIndex
CREATE INDEX "shipment_exceptions_shipment_id_created_at_idx" ON "shipment_exceptions"("shipment_id", "created_at");

-- CreateIndex
CREATE INDEX "shipment_exceptions_status_created_at_idx" ON "shipment_exceptions"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "shipment_exceptions_opened_by_id_idx" ON "shipment_exceptions"("opened_by_id");

-- CreateIndex
CREATE INDEX "shipment_exceptions_resolved_by_id_idx" ON "shipment_exceptions"("resolved_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "documents_supersedes_id_key" ON "documents"("supersedes_id");

-- CreateIndex
CREATE INDEX "documents_unlocked_by_id_idx" ON "documents"("unlocked_by_id");

-- CreateIndex
CREATE INDEX "flag_hits_order_id_status_idx" ON "flag_hits"("order_id", "status");

-- CreateIndex
CREATE INDEX "order_items_order_id_position_idx" ON "order_items"("order_id", "position");

-- CreateIndex
CREATE INDEX "orders_status_auto_confirm_due_at_idx" ON "orders"("status", "auto_confirm_due_at");

-- CreateIndex
CREATE INDEX "orders_buyer_company_id_created_at_idx" ON "orders"("buyer_company_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "orders_supplier_id_created_at_idx" ON "orders"("supplier_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "orders_created_at_idx" ON "orders"("created_at" DESC);

-- CreateIndex
CREATE INDEX "orders_status_changed_at_idx" ON "orders"("status_changed_at" DESC);

-- CreateIndex
CREATE INDEX "orders_inquiry_id_idx" ON "orders"("inquiry_id");

-- CreateIndex
CREATE INDEX "orders_rejected_by_id_idx" ON "orders"("rejected_by_id");

-- CreateIndex
CREATE INDEX "orders_cancelled_by_id_idx" ON "orders"("cancelled_by_id");

-- CreateIndex
CREATE INDEX "orders_deadline_extended_by_id_idx" ON "orders"("deadline_extended_by_id");

-- CreateIndex
CREATE INDEX "orders_delivery_photo_file_id_idx" ON "orders"("delivery_photo_file_id");

-- CreateIndex
CREATE INDEX "shipments_status_created_at_idx" ON "shipments"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "shipments_created_at_idx" ON "shipments"("created_at" DESC);

-- CreateIndex
CREATE INDEX "shipments_carrier_id_idx" ON "shipments"("carrier_id");

-- CreateIndex
CREATE INDEX "shipments_exception_set_by_id_idx" ON "shipments"("exception_set_by_id");

-- CreateIndex
CREATE INDEX "trade_notes_order_id_created_at_idx" ON "trade_notes"("order_id", "created_at");

-- CreateIndex
CREATE INDEX "trade_notes_shipment_id_created_at_idx" ON "trade_notes"("shipment_id", "created_at");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_inquiry_id_fkey" FOREIGN KEY ("inquiry_id") REFERENCES "inquiries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_rejected_by_id_fkey" FOREIGN KEY ("rejected_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_deadline_extended_by_id_fkey" FOREIGN KEY ("deadline_extended_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_delivery_photo_file_id_fkey" FOREIGN KEY ("delivery_photo_file_id") REFERENCES "file_objects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_carrier_id_fkey" FOREIGN KEY ("carrier_id") REFERENCES "carriers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_exception_set_by_id_fkey" FOREIGN KEY ("exception_set_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_supersedes_id_fkey" FOREIGN KEY ("supersedes_id") REFERENCES "documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_unlocked_by_id_fkey" FOREIGN KEY ("unlocked_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "flag_hits" ADD CONSTRAINT "flag_hits_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_notes" ADD CONSTRAINT "trade_notes_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_notes" ADD CONSTRAINT "trade_notes_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_exceptions" ADD CONSTRAINT "shipment_exceptions_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_exceptions" ADD CONSTRAINT "shipment_exceptions_opened_by_id_fkey" FOREIGN KEY ("opened_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_exceptions" ADD CONSTRAINT "shipment_exceptions_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------------------------
-- Backfills (before the CHECKs that depend on them). Idempotent: each only fills NULLs.
-- ---------------------------------------------------------------------------------------------
-- S1 (ADR-010 item 6): orders already delivered get auto_confirm_due_at = delivered_at + 7 days, the value the
-- service sets on entering Delivered, so CRON-05 keeps confirming the existing unconfirmed orders.
UPDATE "orders" SET "auto_confirm_due_at" = "delivered_at" + interval '7 days'
WHERE "delivered_at" IS NOT NULL AND "auto_confirm_due_at" IS NULL;
-- S1: an order already On Hold gets its hold time = the time it entered its current status (best known).
UPDATE "orders" SET "on_hold_at" = "status_changed_at" WHERE "status" = 'on_hold' AND "on_hold_at" IS NULL;
-- S1: an order already Rejected (none exist before M4: SORD-04 is new) gets rejected_at = status time and, when no
-- reason was stored, the explicit marker below instead of an invented reason.
UPDATE "orders" SET "rejected_at" = "status_changed_at" WHERE "status" = 'rejected' AND "rejected_at" IS NULL;
UPDATE "orders" SET "reject_reason" = COALESCE(NULLIF(btrim("cancel_reason"), ''), 'Not recorded (rejected before M4)')
WHERE "status" = 'rejected' AND "reject_reason" IS NULL;
-- S7: shipments already flagged Delayed / with a tracking number get delayed_at / tracking_added_at = updated_at
-- (best known time, as M3 did for inquiries.closed_at).
UPDATE "shipments" SET "delayed_at" = "updated_at" WHERE "delayed" AND "delayed_at" IS NULL;
UPDATE "shipments" SET "tracking_added_at" = "updated_at" WHERE "tracking_number" IS NOT NULL AND "tracking_added_at" IS NULL;
-- S3: every existing payment row is the tracking record of an accepted order (default order_accepted). If an
-- order has more than one row (B-13 instalments were never enabled, so this should not happen), the oldest keeps
-- order_accepted and the rest become `instalment`, so the partial unique index below can be built.
UPDATE "payments" p SET "created_reason" = 'instalment'
FROM (
  SELECT "id", row_number() OVER (PARTITION BY "order_id" ORDER BY "created_at", "id") AS rn FROM "payments"
) d
WHERE p."id" = d."id" AND d.rn > 1 AND p."created_reason" = 'order_accepted';
-- S4: existing flag hits on an order get the real FK (target_id already holds the order id).
UPDATE "flag_hits" f SET "order_id" = f."target_id"
WHERE f."target_type" = 'order' AND f."order_id" IS NULL AND EXISTS (SELECT 1 FROM "orders" o WHERE o."id" = f."target_id");

-- ---------------------------------------------------------------------------------------------
-- Constraints (not expressible in schema.prisma).
-- ---------------------------------------------------------------------------------------------
-- S1: actor ⇒ time; non-blank reasons; BR-ORD-14 condition / photo only with a confirmation; BR-ORD-25 only a
-- Draft is soft-deleted; BR-ORD-09 an extension has a reason.
ALTER TABLE "orders" ADD CONSTRAINT "orders_m4_ck" CHECK (
  "version" >= 1
  AND ("reject_reason" IS NULL OR btrim("reject_reason") <> '')
  AND ("rejected_by_id" IS NULL OR "rejected_at" IS NOT NULL)
  AND ("cancelled_by_id" IS NULL OR "cancelled_at" IS NOT NULL)
  AND ("deadline_extended_by_id" IS NULL OR "deadline_extended_at" IS NOT NULL)
  AND ("deadline_extended_at" IS NULL OR btrim(COALESCE("deadline_extended_reason", '')) <> '')
  AND ("delivery_condition" IS NULL OR "delivery_confirmed_at" IS NOT NULL)
  AND ("delivery_photo_file_id" IS NULL OR "delivery_confirmed_at" IS NOT NULL)
  AND ("deleted_at" IS NULL OR "status" = 'draft')
  AND ("auto_confirm_due_at" IS NULL OR "delivered_at" IS NOT NULL)
);
-- BR-ORD-06: a Rejected order carries its reason and time.
ALTER TABLE "orders" ADD CONSTRAINT "orders_rejected_ck" CHECK (
  "status" <> 'rejected' OR ("reject_reason" IS NOT NULL AND "rejected_at" IS NOT NULL)
);
-- BR-ORD-10: on_hold_at is set exactly while On Hold (like on_hold_from_status, orders_on_hold_ck). Named so that
-- PostgreSQL (CHECKs run in name order) reports orders_on_hold_ck first for a status-only change.
ALTER TABLE "orders" ADD CONSTRAINT "orders_on_hold_time_ck" CHECK (("status" = 'on_hold') = ("on_hold_at" IS NOT NULL));

-- S2 (ADR-010 item 5): a status entry has a target status that differs from the source; other kinds carry no order
-- status; the system has no user; staff and system act for no company; a progress note has a note; notes are
-- non-blank and at most 2,000 characters; metadata is an object.
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_ck" CHECK (
  ("kind" <> 'status_changed' OR ("to_status" IS NOT NULL AND "from_status" IS DISTINCT FROM "to_status"))
  AND ("kind" = 'status_changed' OR ("from_status" IS NULL AND "to_status" IS NULL))
  AND ("actor_kind" <> 'system' OR "actor_id" IS NULL)
  AND ("actor_kind" IN ('buyer', 'supplier') OR "actor_company_id" IS NULL)
  AND ("kind" <> 'progress_note' OR "note" IS NOT NULL)
  AND ("note" IS NULL OR (btrim("note") <> '' AND char_length("note") <= 2000))
  AND jsonb_typeof("metadata") = 'object'
);

-- S4: an Ops order flag is a manual flag with a type instead of a trade reason code; order_id mirrors target_id.
-- Replaces the M3 rule: rows without order_flag_type are checked exactly as before.
ALTER TABLE "flag_hits" DROP CONSTRAINT "flag_hits_manual_ck";
ALTER TABLE "flag_hits" ADD CONSTRAINT "flag_hits_manual_ck" CHECK (
  ("reason_code" IS NULL OR "rule_id" IS NULL)
  AND ("order_flag_type" IS NULL OR ("rule_id" IS NULL AND "reason_code" IS NULL))
  AND ("created_by_id" IS NULL OR ("rule_id" IS NULL AND ("reason_code" IS NOT NULL OR "order_flag_type" IS NOT NULL)))
);
ALTER TABLE "flag_hits" ADD CONSTRAINT "flag_hits_order_ck" CHECK (
  ("order_id" IS NULL OR ("target_type" = 'order' AND "order_id" = "target_id"))
  AND ("order_flag_type" IS NULL OR "order_id" IS NOT NULL)
);

-- S5: exactly one target per trade note (now five possible targets).
ALTER TABLE "trade_notes" DROP CONSTRAINT "trade_notes_target_ck";
ALTER TABLE "trade_notes" ADD CONSTRAINT "trade_notes_target_ck" CHECK (
  num_nonnulls("inquiry_id", "rfq_id", "quotation_id", "order_id", "shipment_id") = 1 AND btrim("body") <> ''
);

-- S6: carrier code is a slug; the tracking link is https and contains the {tracking} placeholder.
ALTER TABLE "carriers" ADD CONSTRAINT "carriers_ck" CHECK (
  "code" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
  AND btrim("name") <> ''
  AND "position" >= 0
  AND ("tracking_url_template" IS NULL OR ("tracking_url_template" ~ '^https://' AND strpos("tracking_url_template", '{tracking}') > 0))
);

-- S7: delayed ⇒ delay time; exception actor ⇒ time; non-blank text.
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_m4_ck" CHECK (
  "version" >= 1
  AND (NOT "delayed" OR "delayed_at" IS NOT NULL)
  AND ("exception_set_by_id" IS NULL OR "exception_set_at" IS NOT NULL)
  AND ("exception_reason" IS NULL OR btrim("exception_reason") <> '')
  AND ("vessel" IS NULL OR btrim("vessel") <> '')
);

-- S8: a replacement is a later version of another row; an unlock has a time and a reason.
ALTER TABLE "documents" ADD CONSTRAINT "documents_m4_ck" CHECK (
  "version" >= 1
  AND ("supersedes_id" IS NULL OR ("supersedes_id" <> "id" AND "version" >= 2))
  AND ("label" IS NULL OR btrim("label") <> '')
  AND ("unlocked_by_id" IS NULL OR "unlocked_at" IS NOT NULL)
  AND ("unlocked_at" IS NULL OR btrim(COALESCE("unlock_reason", '')) <> '')
);

-- S9: EXC- display ids (BR-GEN-20 / B-33 proposed); resolved exactly when resolved_at is set.
ALTER TABLE "shipment_exceptions" ADD CONSTRAINT "shipment_exceptions_public_id_fmt" CHECK ("public_id" ~ '^EXC-[0-9]{4,}$');
ALTER TABLE "shipment_exceptions" ADD CONSTRAINT "shipment_exceptions_ck" CHECK (
  btrim("type") <> '' AND btrim("description") <> ''
  AND (("status" = 'resolved') = ("resolved_at" IS NOT NULL))
  AND ("resolved_by_id" IS NULL OR "resolved_at" IS NOT NULL)
);

-- ---------------------------------------------------------------------------------------------
-- One-live-row rules (partial unique indexes).
-- ---------------------------------------------------------------------------------------------
-- BR-ORD-04 / CTO D6: one direct-order Draft ("cart") per buyer company and supplier. Drafts converted from an
-- inquiry (D7) or created from a quotation are excluded; soft-deleted Drafts do not count.
CREATE UNIQUE INDEX "orders_one_draft_per_supplier_uq" ON "orders" ("buyer_company_id", "supplier_id")
  WHERE "status" = 'draft' AND "deleted_at" IS NULL AND "quotation_id" IS NULL AND "inquiry_id" IS NULL;
-- BR-INQ-07: an inquiry converts to at most one live order (as orders_one_live_per_quotation).
CREATE UNIQUE INDEX "orders_one_live_per_inquiry_uq" ON "orders" ("inquiry_id")
  WHERE "inquiry_id" IS NOT NULL AND "deleted_at" IS NULL AND "status" NOT IN ('cancelled', 'rejected');
-- CTO D1 / BR-PAY-01: one payment tracking record per order from acceptance. Instalment rows (B-13,
-- FF_PAYMENT_INSTALMENTS) use created_reason = instalment and are not limited here.
CREATE UNIQUE INDEX "payments_one_per_order_uq" ON "payments" ("order_id") WHERE "created_reason" = 'order_accepted';
-- BR-SHP-12 off-behaviour (B-87, FF_MULTI_SHIPMENT off): one shipment per order. Approving B-87 drops this index
-- in a later migration. order_id is NOT NULL, so the WHERE clause matches every row; it only keeps the index partial
-- so that schema.prisma keeps `shipments Shipment[]` (a plain unique would make the relation one-to-one).
CREATE UNIQUE INDEX "shipments_one_per_order_uq" ON "shipments" ("order_id") WHERE "order_id" IS NOT NULL;
-- BR-ORD-23: one open Ops flag per order and type (clearing it allows a new one).
CREATE UNIQUE INDEX "flag_hits_order_open_type_uq" ON "flag_hits" ("order_id", "order_flag_type")
  WHERE "status" = 'open' AND "order_flag_type" IS NOT NULL;

-- ---------------------------------------------------------------------------------------------
-- Partial indexes for the M4 list filters and tabs.
-- ---------------------------------------------------------------------------------------------
-- WF-025 / WF-049 / WF-068: lists show live orders (soft-deleted Drafts hidden), newest first.
CREATE INDEX "orders_live_buyer_idx" ON "orders" ("buyer_company_id", "status", "created_at" DESC) WHERE "deleted_at" IS NULL;
CREATE INDEX "orders_live_supplier_idx" ON "orders" ("supplier_id", "status", "created_at" DESC) WHERE "deleted_at" IS NULL;
-- WF-068 filters: Disputed badge (BR-ORD-02) and On Hold.
CREATE INDEX "orders_disputed_idx" ON "orders" ("status_changed_at" DESC) WHERE "has_open_dispute";
CREATE INDEX "orders_on_hold_idx" ON "orders" ("on_hold_at") WHERE "status" = 'on_hold';
-- WF-051 / WF-070 tabs: Delayed, Missing tracking, Exception (BR-SHP-02).
CREATE INDEX "shipments_delayed_idx" ON "shipments" ("delayed_at" DESC) WHERE "delayed";
CREATE INDEX "shipments_missing_tracking_idx" ON "shipments" ("created_at" DESC) WHERE "missing_tracking";
CREATE INDEX "shipments_exception_idx" ON "shipments" ("exception_set_at" DESC) WHERE "exception_type" IS NOT NULL;
-- ORD-11 / SORD-08 / AORD document lists: live documents of an order or shipment.
CREATE INDEX "documents_live_owner_idx" ON "documents" ("owner_type", "owner_id", "created_at") WHERE "deleted_at" IS NULL;
-- WF-068 "flagged" with an order-flag type filter.
CREATE INDEX "flag_hits_open_order_type_idx" ON "flag_hits" ("order_flag_type", "created_at" DESC)
  WHERE "status" = 'open' AND "order_flag_type" IS NOT NULL;
-- Parties' timeline (visibility = parties) per order.
CREATE INDEX "order_events_parties_idx" ON "order_events" ("order_id", "occurred_at", "id") WHERE "visibility" = 'parties';
-- CRON-05 candidates (ADR-010 item 7): delivered, unconfirmed, no open dispute, by due date.
CREATE INDEX "orders_auto_confirm_due_idx" ON "orders" ("auto_confirm_due_at")
  WHERE "status" = 'delivered' AND "delivery_confirmed_at" IS NULL AND NOT "has_open_dispute";
