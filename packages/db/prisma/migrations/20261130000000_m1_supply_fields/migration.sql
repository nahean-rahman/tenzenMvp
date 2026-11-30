-- M1 carry-over from T1-09: SUP-02 inputs that had no column (factory.qcProcess, photo caption/kind).
-- Forward-only, additive; existing rows get NULL / an empty photo list.

-- AlterTable
ALTER TABLE "supplier_companies" ADD COLUMN     "photo_details" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "qc_process" TEXT;

ALTER TABLE "supplier_companies" ADD CONSTRAINT "supplier_companies_photo_details_ck" CHECK (jsonb_typeof("photo_details") = 'array');

-- Bank details now use the dedicated BANK_DETAILS_ENCRYPTION_KEY (key version 2); version 1 rows stay readable.
ALTER TABLE "supplier_bank_accounts" ALTER COLUMN "enc_key_version" SET DEFAULT 2;
