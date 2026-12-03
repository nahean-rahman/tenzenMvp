// SFIN-04 GET /api/v1/supplier/finance/settlements/{settlementId} (WF-053): another company's settlement → 404.
import { route } from "@/server/http/route";
import { settlementParam } from "@/server/services/finance/params";
import { getSupplierSettlement } from "@/server/services/finance/supplier-finance";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, params }) => ({ body: await getSupplierSettlement(session, settlementParam(params.settlementId)) }), {
  auth: "user",
  permission: "supplier.finance.view",
  rateLimit: "read",
});
