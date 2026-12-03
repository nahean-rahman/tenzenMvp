// CRON-08 disputes auto-close (BR-DSP-10: Resolved → Closed after 7 days; BR-DSP-11 hold release; T5-10). GET +
// Authorization: Bearer CRON_SECRET (401 otherwise); `now` injects the job clock only in development/test. On staging it
// joins the staging-cron workflow and runs by hand until B-83 is resolved (T5-31).
import { cronRoute } from "@/server/http/cron";
import { runDisputesAutoClose } from "@/server/services/disputes";

export const dynamic = "force-dynamic";

export const GET = cronRoute((at) => runDisputesAutoClose(at));
