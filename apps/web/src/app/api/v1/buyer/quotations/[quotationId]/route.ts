// BQT-02 GET /api/v1/buyer/quotations/{quotationId}: detail with version history and diff (WF-017, WF-018, WF-019).
import { route } from "@/server/http/route";
import { getBuyerQuotation } from "@/server/services/buyer-quotations";
import { quotationParam } from "@/server/services/supplier-quotations";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, params }) => ({ body: await getBuyerQuotation(session, quotationParam(params.quotationId)) }), {
  auth: "user",
  permission: "buyer.quotations.view",
  rateLimit: "read",
});
