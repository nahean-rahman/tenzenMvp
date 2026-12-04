// STL-08 POST /api/v1/admin/finance/settlements/{settlementId}/reconcile: proposed bank-statement match (B-18); 404 unless FF_BANK_RECONCILIATION is on.
import { settlementReconcileRequestSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { settlementParam } from "@/server/services/finance/params";
import { reconcileAdminSettlement } from "@/server/services/finance/settlements";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_BANK_RECONCILIATION",
  route(
    async ({ session, params, body, ip, userAgent }) => ({
      body: await reconcileAdminSettlement(session, settlementParam(params.settlementId), body, { ip, userAgent }),
    }),
    {
      auth: "staff",
      permission: "admin.finance.settle",
      body: settlementReconcileRequestSchema,
      rateLimit: "write",
      operationId: "adminReconcileSettlement",
      idempotency: "optional",
    },
  ),
);
