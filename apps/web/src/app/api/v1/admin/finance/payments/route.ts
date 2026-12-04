// PAY-02 GET /api/v1/admin/finance/payments (WF-071): payment tracking records with clearance state and holds.
import { adminListPaymentsQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listAdminPayments } from "@/server/services/finance/payments";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listAdminPayments(session, query) }), {
  auth: "staff",
  permission: "admin.finance.view",
  query: adminListPaymentsQuerySchema,
  rateLimit: "read",
});
