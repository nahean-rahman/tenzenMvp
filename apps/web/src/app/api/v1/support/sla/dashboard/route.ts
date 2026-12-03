// SLA-01 SLA dashboard (WF-081, D-10): 404 while FF_SLA_ESCALATION_RULES is off.
import { supportGetSlaDashboardQuerySchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { getSlaDashboard } from "@/server/services/support/dashboard";

export const dynamic = "force-dynamic";

export const GET = flagGate(
  "FF_SLA_ESCALATION_RULES",
  route(async ({ session, query }) => ({ body: await getSlaDashboard(session, query) }), {
    auth: "staff",
    permission: "support.dashboard.view",
    query: supportGetSlaDashboardQuerySchema,
    rateLimit: "read",
  }),
);
