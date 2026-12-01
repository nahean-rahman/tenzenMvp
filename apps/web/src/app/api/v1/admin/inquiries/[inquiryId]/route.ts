// ATRD-02 inquiry detail (WF-067): read-only thread (internal notes never shown), parties, links, flags, notes, case.
import { route } from "@/server/http/route";
import { getAdminInquiry } from "@/server/services/admin-trade";
import { inquiryParam } from "@/server/services/buyer-inquiries";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, params }) => ({ body: await getAdminInquiry(session, inquiryParam(params.inquiryId)) }), {
  auth: "staff",
  permission: "admin.trade.view",
  rateLimit: "read",
});
