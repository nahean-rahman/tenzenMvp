-- M3 contract fields (T3-02 contract 34fc087/b01f6f0; CTO follow-up to T3-04). A new migration rather than an edit,
-- because 20261201000000_m3_quoting is already pushed (forward-only rule).
--   1. RFQ-01 Draft RFQs need only a title: rfqs.description, quantity, unit and deadline become nullable, and CHECK
--      rfqs_draft_fields_ck requires them once status <> 'draft'. Existing rows all have values (NOT NULL until now), so
--      the CHECK validates without any data change. No placeholders are stored.
--   2. B-72 flag-off default: "Not interested" hides the RFQ for the marking user only. rfq_dismissals becomes one row
--      per (rfq, user): unique (rfq_id, user_id), user_id NOT NULL (ON DELETE CASCADE); supplier_id is kept for the
--      flag-on company-wide rule (FF_RFQ_FEED_RULES). The table is new in M3 and has no writer yet, so it is empty; if a
--      row without user_id existed, SET NOT NULL would fail loudly instead of deleting anything.
--   3. INQ-10 buyer reports: flag_hits_manual_ck (20261201000000_m3_quoting) does not restrict the creator to staff,
--      so a buyer user's manual hit (rule_id NULL, reason_code set, created_by_id = buyer) is already valid. No change.

-- DropForeignKey
ALTER TABLE "rfq_dismissals" DROP CONSTRAINT "rfq_dismissals_user_id_fkey";

-- DropIndex
DROP INDEX "rfq_dismissals_rfq_id_supplier_id_key";

-- DropIndex
DROP INDEX "rfq_dismissals_supplier_id_created_at_idx";

-- DropIndex
DROP INDEX "rfq_dismissals_user_id_idx";

-- AlterTable
ALTER TABLE "rfq_dismissals" ALTER COLUMN "user_id" SET NOT NULL;

-- AlterTable
ALTER TABLE "rfqs" ALTER COLUMN "description" DROP NOT NULL,
ALTER COLUMN "quantity" DROP NOT NULL,
ALTER COLUMN "unit" DROP NOT NULL,
ALTER COLUMN "deadline" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "rfq_dismissals_supplier_id_rfq_id_idx" ON "rfq_dismissals"("supplier_id", "rfq_id");

-- CreateIndex
CREATE INDEX "rfq_dismissals_user_id_created_at_idx" ON "rfq_dismissals"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "rfq_dismissals_rfq_id_user_id_key" ON "rfq_dismissals"("rfq_id", "user_id");

-- AddForeignKey
ALTER TABLE "rfq_dismissals" ADD CONSTRAINT "rfq_dismissals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- RFQ-01: everything but the title is optional only while the RFQ is a Draft.
ALTER TABLE "rfqs" ADD CONSTRAINT "rfqs_draft_fields_ck" CHECK (
  "status" = 'draft'
  OR ("description" IS NOT NULL AND "quantity" IS NOT NULL AND "unit" IS NOT NULL AND "deadline" IS NOT NULL)
);
