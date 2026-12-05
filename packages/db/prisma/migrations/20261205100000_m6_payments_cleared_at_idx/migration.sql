-- M6 T6-22 (performance review P4). Index-only migration: no data change.

-- STL-10 clearances report (`WHERE cleared_at >= $from AND cleared_at < $to ORDER BY cleared_at, id`, keyset pages
-- `(cleared_at, id) > ($last)`, CSV and XLSX streamed): without it every page scanned and sorted the payments table.
-- CreateIndex
CREATE INDEX "payments_cleared_at_id_idx" ON "payments"("cleared_at", "id");
