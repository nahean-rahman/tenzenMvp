// STL-05 POST /api/v1/admin/finance/settlements/{settlementId}/mark-paid: Processing → Paid with the payout reference (BR-FIN-03); payments → Settled, BR-NOT-09.
import { settlementMarkPaidRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { settlementParam } from "@/server/services/finance/params";
import { markAdminSettlementPaid } from "@/server/services/finance/settlements";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await markAdminSettlementPaid(session, settlementParam(params.settlementId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.finance.settle",
    body: settlementMarkPaidRequestSchema,
    rateLimit: "write",
    operationId: "adminMarkSettlementPaid",
    idempotency: "optional",
  },
);
