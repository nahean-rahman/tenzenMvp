// ADASH-01: admin KPIs, charts, clearance overview, recent activity and alerts from live queries (WF-058; BR-ADM-02,
// BR-ADM-17 / B-100). `admin.dashboard.view`: every staff role except Support (B-46); amounts masked per spec 12.
import { adminGetDashboardQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { adminDashboard } from "@/server/services/admin-dashboard";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await adminDashboard(session, query) }), {
  auth: "staff",
  permission: "admin.dashboard.view",
  query: adminGetDashboardQuerySchema,
  rateLimit: "read",
});
