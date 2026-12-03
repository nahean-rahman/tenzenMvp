// STL-09 GET /api/v1/admin/finance/exceptions (03 §E, WF-099 needs attention; C5-1 rows, no action while B-97 is off).
import { adminListFinanceExceptionsQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listFinanceExceptions } from "@/server/services/finance/dashboard";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listFinanceExceptions(session, query) }), {
  auth: "staff",
  permission: "admin.finance.view",
  query: adminListFinanceExceptionsQuerySchema,
  rateLimit: "read",
});
