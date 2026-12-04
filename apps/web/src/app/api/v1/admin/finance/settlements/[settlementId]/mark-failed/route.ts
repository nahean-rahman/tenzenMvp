// STL-06 POST /api/v1/admin/finance/settlements/{settlementId}/mark-failed: Processing → Failed with a reason; Super Admin alert (BR-NOT-14).
import { reasonRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { settlementParam } from "@/server/services/finance/params";
import { markAdminSettlementFailed } from "@/server/services/finance/settlements";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await markAdminSettlementFailed(session, settlementParam(params.settlementId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.finance.settle",
    body: reasonRequestSchema,
    rateLimit: "write",
    operationId: "adminMarkSettlementFailed",
    idempotency: "optional",
  },
);
