// INQ-06 POST: mark the supplier messages of the thread read; `buyer.inquiries.view` (Viewers may mark read); no
// audit row (BR-GEN-24, B-76, approved D-31); impersonation 403 (route wrapper); write rate limit.
import { route } from "@/server/http/route";
import { inquiryParam, markBuyerInquiryRead } from "@/server/services/buyer-inquiries";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({
    body: await markBuyerInquiryRead(session, inquiryParam(params.inquiryId), { ip, userAgent }),
  }),
  { auth: "user", permission: "buyer.inquiries.view", rateLimit: "write" },
);
