-- M4 T4-43 (performance review M4 P3): ASHP-01 (WF-070) lists shipments newest activity first
-- (`ORDER BY updated_at DESC, id DESC`). Without an index the page query sorted every shipment.

-- CreateIndex
CREATE INDEX "shipments_updated_at_id_idx" ON "shipments"("updated_at" DESC, "id" DESC);
