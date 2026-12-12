-- D-31 finance (12 Dec 2026): the approved defaults of B-13, B-18, B-19, B-97 (docs/BLOCKERS.md).
--   B-18 (BR-FIN-19, BR-GEN-20 ADJ-, F-ADM-28; FF_BANK_RECONCILIATION): manual ledger adjustments (ADJ-, reason
--        required), CSV bank-statement imports with lines matched by hand (no automatic matching), and the STL-08
--        reconciliation of a Paid settlement as columns instead of an audit row only.
--   B-13 (BR-PAY-08; FF_PAYMENT_INSTALMENTS): instalment rows of one order settle in the same batch, so the
--        "one item per order per settlement" unique index becomes a plain index (one batch per payment stays enforced
--        by settlement_items_one_per_payment_uq).
--   B-97 (BR-PAY-12; FF_REFUND_OUTCOMES): Finance closes the payment row of an order cancelled or rejected after
--        acceptance (PAY-11): closed_at / closed_by_id / close_reason.
--   B-19 (BR-FIN-09; FF_PAYMENT_RECEIPTS): upload purpose `payment_receipt` needs no schema change
--        (file_objects.purpose is free text).
-- No data change for existing rows.

-- CreateEnum
CREATE TYPE "ledger_direction" AS ENUM ('credit', 'debit');

-- CreateEnum
CREATE TYPE "bank_line_status" AS ENUM ('unmatched', 'matched');

-- DropIndex
DROP INDEX "settlement_items_settlement_id_order_id_key";

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "close_reason" TEXT,
ADD COLUMN     "closed_at" TIMESTAMPTZ(3),
ADD COLUMN     "closed_by_id" UUID;

-- AlterTable
ALTER TABLE "settlements" ADD COLUMN     "reconcile_reference" TEXT,
ADD COLUMN     "reconciled_amount_minor" BIGINT,
ADD COLUMN     "reconciled_at" TIMESTAMPTZ(3),
ADD COLUMN     "reconciled_by_id" UUID;

-- CreateTable
CREATE TABLE "ledger_adjustments" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL DEFAULT next_public_id('ADJ'::text),
    "supplier_id" UUID NOT NULL,
    "order_id" UUID,
    "settlement_id" UUID,
    "direction" "ledger_direction" NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "reason" TEXT NOT NULL,
    "posted_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_statement_imports" (
    "id" UUID NOT NULL,
    "file_name" TEXT NOT NULL,
    "line_count" INTEGER NOT NULL,
    "imported_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_statement_imports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_statement_lines" (
    "id" UUID NOT NULL,
    "import_id" UUID NOT NULL,
    "line_no" INTEGER NOT NULL,
    "value_date" DATE NOT NULL,
    "direction" "ledger_direction" NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "reference" TEXT NOT NULL,
    "description" TEXT,
    "status" "bank_line_status" NOT NULL DEFAULT 'unmatched',
    "matched_payment_id" UUID,
    "matched_settlement_id" UUID,
    "fee_difference_minor" BIGINT NOT NULL DEFAULT 0,
    "matched_by_id" UUID,
    "matched_at" TIMESTAMPTZ(3),
    "match_note" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "bank_statement_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ledger_adjustments_public_id_key" ON "ledger_adjustments"("public_id");

-- CreateIndex
CREATE INDEX "ledger_adjustments_supplier_id_created_at_idx" ON "ledger_adjustments"("supplier_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "ledger_adjustments_created_at_idx" ON "ledger_adjustments"("created_at" DESC);

-- CreateIndex
CREATE INDEX "ledger_adjustments_order_id_idx" ON "ledger_adjustments"("order_id");

-- CreateIndex
CREATE INDEX "ledger_adjustments_settlement_id_idx" ON "ledger_adjustments"("settlement_id");

-- CreateIndex
CREATE INDEX "ledger_adjustments_posted_by_id_idx" ON "ledger_adjustments"("posted_by_id");

-- CreateIndex
CREATE INDEX "bank_statement_imports_created_at_idx" ON "bank_statement_imports"("created_at" DESC);

-- CreateIndex
CREATE INDEX "bank_statement_imports_imported_by_id_idx" ON "bank_statement_imports"("imported_by_id");

-- CreateIndex
CREATE INDEX "bank_statement_lines_status_value_date_idx" ON "bank_statement_lines"("status", "value_date");

-- CreateIndex
CREATE INDEX "bank_statement_lines_matched_payment_id_idx" ON "bank_statement_lines"("matched_payment_id");

-- CreateIndex
CREATE INDEX "bank_statement_lines_matched_settlement_id_idx" ON "bank_statement_lines"("matched_settlement_id");

-- CreateIndex
CREATE INDEX "bank_statement_lines_matched_by_id_idx" ON "bank_statement_lines"("matched_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "bank_statement_lines_import_id_line_no_key" ON "bank_statement_lines"("import_id", "line_no");

-- CreateIndex
CREATE INDEX "payments_closed_by_id_idx" ON "payments"("closed_by_id");

-- CreateIndex
CREATE INDEX "settlement_items_settlement_id_order_id_idx" ON "settlement_items"("settlement_id", "order_id");

-- CreateIndex
CREATE INDEX "settlements_reconciled_by_id_idx" ON "settlements"("reconciled_by_id");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_reconciled_by_id_fkey" FOREIGN KEY ("reconciled_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_adjustments" ADD CONSTRAINT "ledger_adjustments_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier_companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_adjustments" ADD CONSTRAINT "ledger_adjustments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_adjustments" ADD CONSTRAINT "ledger_adjustments_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "settlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_adjustments" ADD CONSTRAINT "ledger_adjustments_posted_by_id_fkey" FOREIGN KEY ("posted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statement_imports" ADD CONSTRAINT "bank_statement_imports_imported_by_id_fkey" FOREIGN KEY ("imported_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_import_id_fkey" FOREIGN KEY ("import_id") REFERENCES "bank_statement_imports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_matched_payment_id_fkey" FOREIGN KEY ("matched_payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_matched_settlement_id_fkey" FOREIGN KEY ("matched_settlement_id") REFERENCES "settlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_matched_by_id_fkey" FOREIGN KEY ("matched_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------------------------
-- Rules Prisma cannot express.
-- ---------------------------------------------------------------------------------------------
-- BR-GEN-20: ADJ- display ids (the wireframe numbering continues at ADJ-0044).
ALTER TABLE "ledger_adjustments" ADD CONSTRAINT "ledger_adjustments_public_id_fmt" CHECK ("public_id" ~ '^ADJ-[0-9]{4,}$');
INSERT INTO "id_counter" ("prefix", "value") VALUES ('ADJ', 43)
ON CONFLICT ("prefix") DO UPDATE SET "value" = GREATEST("id_counter"."value", EXCLUDED."value");
-- B-18: a positive amount in an ISO currency and a non-blank reason (at most 2,000 characters).
ALTER TABLE "ledger_adjustments" ADD CONSTRAINT "ledger_adjustments_ck" CHECK (
  "amount_minor" > 0 AND "currency" ~ '^[A-Z]{3}$'
  AND btrim("reason") <> '' AND char_length("reason") <= 2000
);
ALTER TABLE "bank_statement_imports" ADD CONSTRAINT "bank_statement_imports_ck" CHECK (
  btrim("file_name") <> '' AND char_length("file_name") <= 200 AND "line_count" > 0
);
-- B-18: a line is matched to exactly one payment or settlement exactly while Matched, with when; a fee difference,
-- matcher and note only on a matched line; non-blank reference.
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_ck" CHECK (
  "version" >= 1 AND "line_no" >= 1
  AND "amount_minor" > 0 AND "currency" ~ '^[A-Z]{3}$'
  AND btrim("reference") <> '' AND char_length("reference") <= 200
  AND ("description" IS NULL OR char_length("description") <= 500)
  AND ("status" = 'matched') = (num_nonnulls("matched_payment_id", "matched_settlement_id") = 1)
  AND ("status" = 'matched') = ("matched_at" IS NOT NULL)
  AND ("status" = 'matched' OR ("fee_difference_minor" = 0 AND "matched_by_id" IS NULL AND "match_note" IS NULL))
  AND ("match_note" IS NULL OR (btrim("match_note") <> '' AND char_length("match_note") <= 1000))
);
-- B-18: a payment or a settlement is matched by at most one bank line.
CREATE UNIQUE INDEX "bank_statement_lines_one_per_payment_uq" ON "bank_statement_lines" ("matched_payment_id") WHERE "matched_payment_id" IS NOT NULL;
CREATE UNIQUE INDEX "bank_statement_lines_one_per_settlement_uq" ON "bank_statement_lines" ("matched_settlement_id") WHERE "matched_settlement_id" IS NOT NULL;
-- STL-08: a reconciliation has its time, reference and amount together, only on a Paid batch.
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_reconciled_ck" CHECK (
  ("reconciled_at" IS NULL) = ("reconcile_reference" IS NULL)
  AND ("reconciled_at" IS NULL) = ("reconciled_amount_minor" IS NULL)
  AND ("reconciled_at" IS NULL OR "status" = 'paid')
  AND ("reconcile_reference" IS NULL OR (btrim("reconcile_reference") <> '' AND char_length("reconcile_reference") <= 200))
  AND ("reconciled_amount_minor" IS NULL OR "reconciled_amount_minor" >= 0)
  AND ("reconciled_by_id" IS NULL OR "reconciled_at" IS NOT NULL)
);
-- B-97: a closed payment has its time and a non-blank reason (at most 2,000 characters).
ALTER TABLE "payments" ADD CONSTRAINT "payments_closed_ck" CHECK (
  ("closed_at" IS NULL) = ("close_reason" IS NULL)
  AND ("close_reason" IS NULL OR (btrim("close_reason") <> '' AND char_length("close_reason") <= 2000))
  AND ("closed_by_id" IS NULL OR "closed_at" IS NOT NULL)
);
-- WF-102 unmatched lines, oldest first.
CREATE INDEX "bank_statement_lines_unmatched_idx" ON "bank_statement_lines" ("value_date", "id") WHERE "status" = 'unmatched';
