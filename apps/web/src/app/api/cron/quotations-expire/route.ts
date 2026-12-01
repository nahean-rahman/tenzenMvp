// CRON-02 quotation validity expiry (BR-QT-03, BR-QT-13 / B-77; ADR-008 item 6). GET + Authorization: Bearer
// CRON_SECRET (401 otherwise); `now` injects the job clock only in development/test. Daily on staging through the
// staging-cron GitHub workflow (D-26).
import { cronRoute } from "@/server/http/cron";
import { runQuotationsExpire } from "@/server/services/trade-expiry";

export const dynamic = "force-dynamic";

export const GET = cronRoute(runQuotationsExpire);
