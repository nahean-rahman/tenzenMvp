-- D-31 discovery and trust (founder approval 12 Dec 2026 of B-23, B-60, B-64 proposed defaults).
--   * users.units                (B-64 (a), BR-ACC-16, FF_UNIT_PREFERENCE): metric / imperial display preference.
--   * search_logs                (B-60, BR-DISC-09, FF_DISCOVERY_PERSONALIZATION): popular-search chips source. No
--                                 user, company, session, IP or user-agent column by design ("no user data kept").
--   * supplier_reviews           (B-23, BR-ORD-26, FF_SUPPLIER_REVIEWS): one 1-5 star review per Completed order,
--                                 replacing the M4 `order.reviewed` audit-row storage (copied below; audit rows stay).

-- CreateEnum
CREATE TYPE "unit_system" AS ENUM ('metric', 'imperial');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "units" "unit_system" NOT NULL DEFAULT 'metric';

-- CreateTable
CREATE TABLE "search_logs" (
    "id" UUID NOT NULL,
    "query" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "result_count" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "search_logs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "search_logs_scope_ck" CHECK ("scope" IN ('products', 'suppliers')),
    CONSTRAINT "search_logs_query_ck" CHECK (char_length("query") BETWEEN 1 AND 100),
    CONSTRAINT "search_logs_result_count_ck" CHECK ("result_count" >= 0)
);

-- CreateTable
CREATE TABLE "supplier_reviews" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "buyer_company_id" UUID NOT NULL,
    "author_user_id" UUID,
    "rating" SMALLINT NOT NULL,
    "comment" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "supplier_reviews_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "supplier_reviews_rating_ck" CHECK ("rating" BETWEEN 1 AND 5),
    CONSTRAINT "supplier_reviews_comment_ck" CHECK ("comment" IS NULL OR char_length("comment") <= 2000)
);

-- CreateIndex
CREATE INDEX "search_logs_created_at_idx" ON "search_logs"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_reviews_order_id_key" ON "supplier_reviews"("order_id");

-- CreateIndex
CREATE INDEX "supplier_reviews_supplier_id_created_at_idx" ON "supplier_reviews"("supplier_id", "created_at");

-- CreateIndex
CREATE INDEX "supplier_reviews_buyer_company_id_idx" ON "supplier_reviews"("buyer_company_id");

-- CreateIndex
CREATE INDEX "supplier_reviews_author_user_id_idx" ON "supplier_reviews"("author_user_id");

-- AddForeignKey
ALTER TABLE "supplier_reviews" ADD CONSTRAINT "supplier_reviews_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_reviews" ADD CONSTRAINT "supplier_reviews_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier_companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_reviews" ADD CONSTRAINT "supplier_reviews_buyer_company_id_fkey" FOREIGN KEY ("buyer_company_id") REFERENCES "buyer_companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_reviews" ADD CONSTRAINT "supplier_reviews_author_user_id_fkey" FOREIGN KEY ("author_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Data: copy the reviews ORD-14 stored as `order.reviewed` audit rows (M4, FF_SUPPLIER_REVIEWS) into the table. The
-- first row per order wins (ORD-14 refused a second one); the review keeps the audit row's id and time, so ids ORD-14
-- already returned stay valid. Supplier and buyer come from the order (the source of truth), the author from the
-- audit actor when that user still exists. Rows with a rating outside 1-5 are skipped. The audit rows are kept.
INSERT INTO "supplier_reviews" ("id", "order_id", "supplier_id", "buyer_company_id", "author_user_id", "rating", "comment", "created_at", "updated_at")
SELECT DISTINCT ON (a."entity_id")
       a."id", o."id", o."supplier_id", o."buyer_company_id", u."id",
       (a."after"->>'rating')::smallint,
       NULLIF(left(btrim(a."after"->>'comment'), 2000), ''),
       a."created_at", a."created_at"
FROM "audit_logs" a
JOIN "orders" o ON o."id" = a."entity_id"
LEFT JOIN "users" u ON u."id" = a."actor_id"
WHERE a."action" = 'order.reviewed'
  AND a."entity_type" = 'Order'
  AND jsonb_typeof(a."after"->'rating') = 'number'
  AND (a."after"->>'rating')::numeric IN (1, 2, 3, 4, 5)
ORDER BY a."entity_id", a."created_at", a."id"
ON CONFLICT ("order_id") DO NOTHING;
