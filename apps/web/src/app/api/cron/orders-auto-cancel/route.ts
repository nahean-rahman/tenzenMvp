// CRON-04 orders auto-cancel (BR-ORD-05, BR-NOT-15; ADR-010 items 6 and 7; T4-22). GET + Authorization: Bearer
// CRON_SECRET (401 otherwise); `now` injects the job clock only in development/test. On staging it runs through the
// staging-cron workflow until B-83 is resolved (C8).
import { cronRoute } from "@/server/http/cron";
import { runOrdersAutoCancel } from "@/server/services/order-jobs";

export const dynamic = "force-dynamic";

export const GET = cronRoute((at) => runOrdersAutoCancel(at));
