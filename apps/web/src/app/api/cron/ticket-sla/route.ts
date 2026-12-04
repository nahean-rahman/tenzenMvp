// CRON-07 ticket SLA (BR-TKT-03 at-risk / breached / first-response stamps, BR-TKT-05 auto-close Resolved after 5 days,
// D-10 escalation rules with FF_SLA_ESCALATION_RULES; ADR-011 item 8). GET + Authorization: Bearer CRON_SECRET (401
// otherwise); `now` injects the job clock only in development / test. On staging it runs through the staging-cron
// workflow until B-83 is resolved (T5-31).
import { cronRoute } from "@/server/http/cron";
import { runTicketSla } from "@/server/services/support/jobs";

export const dynamic = "force-dynamic";

export const GET = cronRoute((at) => runTicketSla(at));
