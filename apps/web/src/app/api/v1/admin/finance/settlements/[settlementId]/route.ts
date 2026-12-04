// STL-03 GET /api/v1/admin/finance/settlements/{settlementId} (WF-102): detail, approvals, allowed actions, history.
import { route } from "@/server/http/route";
import { settlementParam } from "@/server/services/finance/params";
import { getAdminSettlement } from "@/server/services/finance/settlements";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, params }) => ({ body: await getAdminSettlement(session, settlementParam(params.settlementId)) }), {
  auth: "staff",
  permission: "admin.finance.view",
  rateLimit: "read",
});
