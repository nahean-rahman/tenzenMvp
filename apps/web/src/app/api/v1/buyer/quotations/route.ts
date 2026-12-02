// BQT-01 GET /api/v1/buyer/quotations: every non-draft quotation addressed to the caller's company (F-QT-02, WF-017,
// WF-019). docs/api/openapi.yaml (T3-03).
import { buyerQuotationsQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listBuyerQuotations } from "@/server/services/buyer-quotations";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listBuyerQuotations(session, query) }), {
  auth: "user",
  permission: "buyer.quotations.view",
  query: buyerQuotationsQuerySchema,
  rateLimit: "read",
});
