// CRON-05 orders auto-confirm (BR-ORD-16, BR-DSP-02, BR-NOT-08/15, CTO D1; ADR-010 items 6 and 7; T4-22). GET +
// Authorization: Bearer CRON_SECRET (401 otherwise); `now` injects the job clock only in development/test. On staging it
// runs through the staging-cron workflow until B-83 is resolved (C8).
import { cronRoute } from "@/server/http/cron";
import { runOrdersAutoConfirm } from "@/server/services/order-jobs";

export const dynamic = "force-dynamic";

export const GET = cronRoute((at) => runOrdersAutoConfirm(at));
