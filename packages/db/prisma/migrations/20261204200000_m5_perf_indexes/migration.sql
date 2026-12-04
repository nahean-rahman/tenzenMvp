-- M5 T5-28 (performance review M5 P2-7, P3-8). Index-only migration: no data change.

-- P3-8: TKT-02 default sort `updated_desc` (`ORDER BY updated_at DESC, id DESC`) over every ticket in scope; without it
-- the page query sorted the whole table.
-- CreateIndex
CREATE INDEX "tickets_updated_at_id_idx" ON "tickets"("updated_at" DESC, "id" DESC);

-- P2-7: ADASH-01 "job failed" alert (`type = 'system.job_failed'` in the range) scanned every notification.
CREATE INDEX "notifications_job_failed_created_at_idx" ON "notifications" ("created_at") WHERE "type" = 'system.job_failed';

-- P2-7: ADASH-01 gross trade value (orders accepted in the range) scanned every order.
CREATE INDEX "orders_accepted_at_idx" ON "orders" ("accepted_at") WHERE "accepted_at" IS NOT NULL;
