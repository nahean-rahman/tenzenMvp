// INQ-03 GET: inquiry detail with the WF-019 context panel. `buyer.inquiries.view` (Owner, Manager, Viewer); another
// company's or a soft-deleted inquiry is 404 (trade-access, ADR-009); read rate limit.
import { route } from "@/server/http/route";
import { getBuyerInquiry, inquiryParam } from "@/server/services/buyer-inquiries";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, params }) => ({ body: await getBuyerInquiry(session, inquiryParam(params.inquiryId)) }), {
  auth: "user",
  permission: "buyer.inquiries.view",
  rateLimit: "read",
});
