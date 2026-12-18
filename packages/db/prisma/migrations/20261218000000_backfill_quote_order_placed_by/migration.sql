-- Backfill orders.placed_by_user_id for orders created by accepting a quotation (trade-state acceptQuotation).
-- The accept path set created_by_id but not placed_by_user_id from M4 (20261202010000_m4_contract_fields) until
-- this fix, so the supplier never saw the buyer contact (SORD-02, CTO D5) on those orders.
-- Idempotent: only fills NULLs, only quotation orders, and only when the creator is a member of the order's buyer
-- company (the accepting buyer user), the same guard as the M4 backfill.
UPDATE "orders" o SET "placed_by_user_id" = o."created_by_id"
WHERE o."placed_by_user_id" IS NULL AND o."quotation_id" IS NOT NULL AND o."status" <> 'draft'
  AND EXISTS (
    SELECT 1 FROM "memberships" m
    WHERE m."user_id" = o."created_by_id" AND m."company_kind" = 'buyer' AND m."buyer_company_id" = o."buyer_company_id"
  );
