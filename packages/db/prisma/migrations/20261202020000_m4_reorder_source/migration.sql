-- M4 T4-16 (ORD-13 reorder, BR-ORD-19; contract OrderSource `kind = reorder`, `reorderedFromId`; CTO ruling 2 Dec 2026
-- (T4-03): a reorder creates a SEPARATE Draft, never merged into the direct-request Draft):
--   * orders.reordered_from_id: the Completed order a reorder Draft copies (SET NULL if that order row ever goes).
--   * orders_one_draft_per_supplier_uq (BR-ORD-04 / CTO D6, one direct-request cart per buyer company and supplier)
--     now also excludes reorder Drafts, which are not the cart. The index is otherwise unchanged.

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "reordered_from_id" UUID;

-- CreateIndex
CREATE INDEX "orders_reordered_from_id_idx" ON "orders"("reordered_from_id");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_reordered_from_id_fkey" FOREIGN KEY ("reordered_from_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- One direct-request cart Draft per buyer company and supplier (reorder Drafts excluded).
DROP INDEX "orders_one_draft_per_supplier_uq";
CREATE UNIQUE INDEX "orders_one_draft_per_supplier_uq" ON "orders" ("buyer_company_id", "supplier_id")
  WHERE "status" = 'draft' AND "deleted_at" IS NULL AND "quotation_id" IS NULL AND "inquiry_id" IS NULL
    AND "reordered_from_id" IS NULL;
