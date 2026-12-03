// STL-07 POST /api/v1/admin/finance/settlements/{settlementId}/retry: Failed → Processing (retry_count + 1).
import { settlementRetryRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { settlementParam } from "@/server/services/finance/params";
import { retryAdminSettlement } from "@/server/services/finance/settlements";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await retryAdminSettlement(session, settlementParam(params.settlementId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.finance.settle",
    body: settlementRetryRequestSchema,
    optionalBody: true,
    rateLimit: "write",
    operationId: "adminRetrySettlement",
    idempotency: "optional",
  },
);
