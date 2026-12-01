// ATRD-06 quotation detail (WF-067): current terms, versions and diff, decision, flags, notes, case.
import { route } from "@/server/http/route";
import { getAdminQuotation } from "@/server/services/admin-trade";
import { quotationParam } from "@/server/services/supplier-quotations";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, params }) => ({ body: await getAdminQuotation(session, quotationParam(params.quotationId)) }), {
  auth: "staff",
  permission: "admin.trade.view",
  rateLimit: "read",
});
