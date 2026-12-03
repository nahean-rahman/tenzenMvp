// TKT-01 agent dashboard (WF-077): KPIs, my queue, by category, trend, escalations awaiting me. Live queries.
import { supportGetDashboardQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { getSupportDashboard } from "@/server/services/support/dashboard";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await getSupportDashboard(session, query) }), {
  auth: "staff",
  permission: "support.dashboard.view",
  query: supportGetDashboardQuerySchema,
  rateLimit: "read",
});
