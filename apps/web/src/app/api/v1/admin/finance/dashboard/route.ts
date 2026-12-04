// PAY-01 GET /api/v1/admin/finance/dashboard (WF-099): live payment-status dashboard, masked per BR-FIN-11.
import { adminGetFinanceDashboardQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { getFinanceDashboard } from "@/server/services/finance/dashboard";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await getFinanceDashboard(session, query) }), {
  auth: "staff",
  permission: "admin.finance.view",
  query: adminGetFinanceDashboardQuerySchema,
  rateLimit: "read",
});
