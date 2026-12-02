-- M3 quotation drafts (T3-03 contract f9e4fe3: SQT-02 create / SQT-04 autosave may leave every commercial field empty;
-- SQT-05 checks completeness). A new migration because 20261201000000/010000 are already pushed (forward-only rule).
--   1. quotations.quantity, unit, unit_price_minor and total_minor become nullable.
--   2. CHECK quotations_draft_fields_ck (same pattern as rfqs_draft_fields_ck): every non-draft row, head or revision
--      snapshot, has all four. Existing rows all have values (NOT NULL until now), so it validates without a data change.
--   3. In a draft the total is present exactly when it can be computed (quantity and unit price both set), so a draft
--      never carries a stale or missing total; quotations_money_ck (unchanged) then checks total = quantity x unit price
--      + freight whenever the values are present. With NULLs that CHECK evaluates to NULL and passes, which is why (2)
--      is what keeps a submitted quotation from going through without totals.

-- AlterTable
ALTER TABLE "quotations" ALTER COLUMN "quantity" DROP NOT NULL,
ALTER COLUMN "unit" DROP NOT NULL,
ALTER COLUMN "unit_price_minor" DROP NOT NULL,
ALTER COLUMN "total_minor" DROP NOT NULL;

ALTER TABLE "quotations" ADD CONSTRAINT "quotations_draft_fields_ck" CHECK (
  ("status" = 'draft'
    OR ("quantity" IS NOT NULL AND "unit" IS NOT NULL AND "unit_price_minor" IS NOT NULL AND "total_minor" IS NOT NULL))
  AND (("total_minor" IS NULL) = ("quantity" IS NULL OR "unit_price_minor" IS NULL))
);
