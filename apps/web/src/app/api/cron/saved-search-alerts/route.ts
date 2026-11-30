// CRON-09 saved-search alerts (D-10, BR-DISC-17; 404 while FF_SAVED_SEARCHES is off). GET + Authorization: Bearer
// CRON_SECRET (401 otherwise); `now` injects the job clock only in development/test. Daily on staging through the
// staging-cron GitHub workflow (D-26).
import { flagGate } from "@/server/http/flag-gate";
import { cronRoute } from "@/server/http/cron";
import { runSavedSearchAlerts } from "@/server/services/saved-search-alerts";

export const dynamic = "force-dynamic";

export const GET = flagGate("FF_SAVED_SEARCHES", cronRoute(runSavedSearchAlerts));
