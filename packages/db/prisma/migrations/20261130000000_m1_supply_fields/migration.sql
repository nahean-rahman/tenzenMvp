-- M1 carry-over from T1-09: SUP-02 inputs that had no column (factory.qcProcess, photo caption/kind).
-- Forward-only, additive; existing rows get NULL / an empty photo list.

-- AlterTable
ALTER TABLE "supplier_companies" ADD COLUMN     "photo_details" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "qc_process" TEXT;

ALTER TABLE "supplier_companies" ADD CONSTRAINT "supplier_companies_photo_details_ck" CHECK (jsonb_typeof("photo_details") = 'array');

-- Bank details now use the dedicated BANK_DETAILS_ENCRYPTION_KEY (key version 2); version 1 rows stay readable.
ALTER TABLE "supplier_bank_accounts" ALTER COLUMN "enc_key_version" SET DEFAULT 2;

-- ---------------------------------------------------------------------------------------------
-- Product lane needs (T1-13..15): custom specs column, nullable draft MOQ / unit, HS notes, `inquiry` flag target.
-- ---------------------------------------------------------------------------------------------

-- AlterEnum (not used anywhere in this file: PostgreSQL forbids using a value added in the same transaction).
ALTER TYPE "flag_target" ADD VALUE 'inquiry';

-- AlterTable
ALTER TABLE "hs_codes" ADD COLUMN     "notes" TEXT;

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "custom_specs" JSONB NOT NULL DEFAULT '[]',
ALTER COLUMN "moq" DROP NOT NULL,
ALTER COLUMN "unit" DROP NOT NULL;

-- Data move: custom specs and the "MOQ not set" marker lived under reserved `$` keys of products.attributes, and a
-- draft without a unit stored ''. Move them to the real columns and drop the reserved keys.
UPDATE "products"
SET "custom_specs" = "attributes" -> '$customSpecs'
WHERE jsonb_typeof("attributes" -> '$customSpecs') = 'array';
UPDATE "products" SET "moq" = NULL WHERE "attributes" ->> '$moqUnset' = 'true';
UPDATE "products" SET "unit" = NULL WHERE "unit" = '';
UPDATE "products"
SET "attributes" = "attributes" - '$customSpecs' - '$moqUnset'
WHERE "attributes" ? '$customSpecs' OR "attributes" ? '$moqUnset';

ALTER TABLE "products" ADD CONSTRAINT "products_custom_specs_ck" CHECK (jsonb_typeof("custom_specs") = 'array');
-- Drafts (and drafts archived as drafts) may omit MOQ and unit; every submitted state needs both (PRD-04 validation
-- enforces the same on submit). products_money_ck still requires moq > 0 when present.
ALTER TABLE "products" ADD CONSTRAINT "products_moq_unit_ck" CHECK (
  "status" IN ('draft', 'archived') OR ("moq" IS NOT NULL AND "unit" IS NOT NULL AND "unit" <> '')
);
