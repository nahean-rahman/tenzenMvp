-- M4 T4-02 contract follow-up to 20261202000000_m4_fulfilment (CTO, 2 Dec 2026; contract commit 0ff6e25):
--   * orders.placed_by_user_id: the buyer user who placed / submitted the order (SORD-02 buyer contact, CTO D5).
--   * order_event_kind + documents_unlocked (FF_ORDER_DOCUMENT_LOCKS, B-85) and shipment_reassigned
--     (FF_SHIPMENT_REASSIGN, B-86): staff-only kinds written only with their proposed flags on. The ADR-010 item 4/5
--     kinds are already in the type (20261202000000_m4_fulfilment).
-- The new enum values are not used in this migration (PostgreSQL cannot use an added value before commit).

-- AlterEnum
ALTER TYPE "order_event_kind" ADD VALUE 'documents_unlocked';
ALTER TYPE "order_event_kind" ADD VALUE 'shipment_reassigned';

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "placed_by_user_id" UUID;

-- CreateIndex
CREATE INDEX "orders_placed_by_user_id_idx" ON "orders"("placed_by_user_id");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_placed_by_user_id_fkey" FOREIGN KEY ("placed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------------------------
-- Backfill (idempotent: only fills NULLs; Drafts stay NULL because nobody has placed them yet).
-- 1. Orders created by the M3 accept path (ADR-008 §4): the actor of the order's `order.created` audit row is the
--    buyer user who accepted the quotation, i.e. who placed the order. Earliest row wins; the user must still exist.
-- 2. Orders without that audit row (spec 11 sample orders): created_by_id, but only when that user is a member of
--    the order's buyer company, so a supplier or staff creator is never recorded as the buyer contact.
-- ---------------------------------------------------------------------------------------------
UPDATE "orders" o SET "placed_by_user_id" = a."actor_id"
FROM (
  SELECT DISTINCT ON ("entity_id") "entity_id", "actor_id"
  FROM "audit_logs"
  WHERE "action" = 'order.created' AND "entity_type" = 'Order' AND "entity_id" IS NOT NULL AND "actor_id" IS NOT NULL
  ORDER BY "entity_id", "created_at", "id"
) a
WHERE o."id" = a."entity_id" AND o."placed_by_user_id" IS NULL AND o."status" <> 'draft'
  AND EXISTS (SELECT 1 FROM "users" u WHERE u."id" = a."actor_id");

UPDATE "orders" o SET "placed_by_user_id" = o."created_by_id"
WHERE o."placed_by_user_id" IS NULL AND o."status" <> 'draft'
  AND EXISTS (
    SELECT 1 FROM "memberships" m
    WHERE m."user_id" = o."created_by_id" AND m."company_kind" = 'buyer' AND m."buyer_company_id" = o."buyer_company_id"
  );
