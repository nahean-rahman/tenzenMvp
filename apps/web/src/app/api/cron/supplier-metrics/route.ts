// CRON-11 supplier metrics (BR-ADM-08, B-23 approved D-31; 404 while FF_SUPPLIER_METRICS is off, like CRON-09).
// GET + Authorization: Bearer CRON_SECRET (401 otherwise); `now` injects the job clock only in development/test.
// Daily on staging through the staging-cron GitHub workflow (D-26).
import { flagGate } from "@/server/http/flag-gate";
import { cronRoute } from "@/server/http/cron";
import { runSupplierMetrics } from "@/server/services/supplier-metrics";

export const dynamic = "force-dynamic";

export const GET = flagGate("FF_SUPPLIER_METRICS", cronRoute(runSupplierMetrics));
