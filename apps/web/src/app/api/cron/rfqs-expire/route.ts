// CRON-03 RFQ deadline expiry (BR-RFQ-05, BR-NOT-15; FF_RFQ_CLOSE_RULES side effect; ADR-008 item 6). GET +
// Authorization: Bearer CRON_SECRET (401 otherwise); `now` injects the job clock only in development/test. Daily on
// staging through the staging-cron GitHub workflow (D-26).
import { cronRoute } from "@/server/http/cron";
import { runRfqsExpire } from "@/server/services/trade-expiry";

export const dynamic = "force-dynamic";

export const GET = cronRoute(runRfqsExpire);
