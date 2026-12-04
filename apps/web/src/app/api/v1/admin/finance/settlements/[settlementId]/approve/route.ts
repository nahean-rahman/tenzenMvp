// STL-04 POST /api/v1/admin/finance/settlements/{settlementId}/approve: approval; above USD 50,000 a second, different Finance approver (BR-FIN-04).
import { settlementApproveRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { settlementParam } from "@/server/services/finance/params";
import { approveAdminSettlement } from "@/server/services/finance/settlements";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await approveAdminSettlement(session, settlementParam(params.settlementId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.finance.settle",
    body: settlementApproveRequestSchema,
    optionalBody: true,
    rateLimit: "write",
    operationId: "adminApproveSettlement",
    idempotency: "optional",
  },
);
