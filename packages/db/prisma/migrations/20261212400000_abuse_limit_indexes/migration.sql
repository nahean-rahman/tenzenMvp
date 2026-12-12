-- B-67 abuse limits (approved D-31). Index-only migration: no data change.

-- INQ-01 counts the buyer company's inquiries of the last 24 hours, overall and per supplier, on every send.
-- CreateIndex
CREATE INDEX "inquiries_buyer_company_id_created_at_idx" ON "inquiries"("buyer_company_id", "created_at");

-- CreateIndex
CREATE INDEX "inquiries_buyer_company_id_supplier_id_created_at_idx" ON "inquiries"("buyer_company_id", "supplier_id", "created_at");
