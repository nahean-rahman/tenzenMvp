-- D-31 (founder approval of the proposed defaults, 12 Dec 2026): order and shipment items of the D-31 build.
--
-- 1. BR-SHP-12 (B-87, FF_MULTI_SHIPMENT): several shipments per order. The M4 partial unique index
--    shipments_one_per_order_uq kept one shipment per order (the flag-off behaviour) and is dropped here, as its
--    migration comment said. The rule needs no replacement constraint: an order may hold any number of shipments,
--    the non-unique shipments_order_id_idx serves the per-order lookups, and the flag-off limit (SSHP-02 / AORD-12
--    409 `shipment_exists` for a second shipment) is enforced by the order state service under the order's row lock
--    (every shipment insert and move locks its order first, ADR-010 item 2), so two requests cannot both insert.
DROP INDEX IF EXISTS "shipments_one_per_order_uq";

-- 2. BR-SHP-09 (B-32, FF_SHIPMENT_INCIDENTS): an incident record has a type, impact, evidence and a timeline (WF-098).
--    `impact` is the free-text "Impact" line; `severity` already existed. Nullable: existing rows keep no impact.
ALTER TABLE "shipment_exceptions" ADD COLUMN "impact" TEXT;
ALTER TABLE "shipment_exceptions" ADD CONSTRAINT "shipment_exceptions_impact_len_ck" CHECK ("impact" IS NULL OR char_length("impact") <= 500);

-- CreateTable
CREATE TABLE "shipment_exception_events" (
    "id" UUID NOT NULL,
    "exception_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "note" TEXT,
    "actor_id" UUID,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shipment_exception_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shipment_exception_events_kind_ck" CHECK ("kind" IN ('opened', 'updated', 'comment', 'resolved'))
);

-- CreateIndex
CREATE INDEX "shipment_exception_events_exception_id_occurred_at_idx" ON "shipment_exception_events"("exception_id", "occurred_at");

-- CreateIndex
CREATE INDEX "shipment_exception_events_actor_id_idx" ON "shipment_exception_events"("actor_id");

-- AddForeignKey
ALTER TABLE "shipment_exception_events" ADD CONSTRAINT "shipment_exception_events_exception_id_fkey" FOREIGN KEY ("exception_id") REFERENCES "shipment_exceptions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_exception_events" ADD CONSTRAINT "shipment_exception_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Back-fill: every existing incident gets its `opened` (and `resolved`) timeline row, so no timeline starts empty.
INSERT INTO "shipment_exception_events" ("id", "exception_id", "kind", "note", "actor_id", "occurred_at")
SELECT gen_random_uuid(), e."id", 'opened', e."description", e."opened_by_id", e."created_at" FROM "shipment_exceptions" e;
INSERT INTO "shipment_exception_events" ("id", "exception_id", "kind", "note", "actor_id", "occurred_at")
SELECT gen_random_uuid(), e."id", 'resolved', e."resolution_note", e."resolved_by_id", e."resolved_at"
FROM "shipment_exceptions" e WHERE e."status" = 'resolved' AND e."resolved_at" IS NOT NULL;
