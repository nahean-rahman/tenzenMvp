// CRON-10 rate_limits purge (C6-8; GET + Authorization: Bearer CRON_SECRET; `now` only in development/test).
import { cronRoute } from "@/server/http/cron";
import { runRateLimitsPurge } from "@/server/services/rate-limits-purge";

export const dynamic = "force-dynamic";

export const GET = cronRoute((at) => runRateLimitsPurge(at));
