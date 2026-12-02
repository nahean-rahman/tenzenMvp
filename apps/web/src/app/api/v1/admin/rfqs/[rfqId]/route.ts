// ATRD-04 RFQ detail (WF-067): every field, buyer and posting user, quotations, timeline, flags, notes, case.
import { route } from "@/server/http/route";
import { getAdminRfq } from "@/server/services/admin-trade";
import { rfqParam } from "@/server/services/rfqs";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, params }) => ({ body: await getAdminRfq(session, rfqParam(params.rfqId)) }), {
  auth: "staff",
  permission: "admin.trade.view",
  rateLimit: "read",
});
