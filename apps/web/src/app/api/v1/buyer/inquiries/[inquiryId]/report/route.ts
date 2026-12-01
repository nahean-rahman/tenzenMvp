// INQ-10 POST: report abuse / an off-platform payment attempt (BR-INQ-14; manual flag hit, one open per buyer company);
// `buyer.inquiries.write`; optional Idempotency-Key; write rate limit; impersonation 403 (route wrapper).
import { inquiryReportCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { inquiryParam, reportInquiry } from "@/server/services/buyer-inquiries";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await reportInquiry(session, inquiryParam(params.inquiryId), body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "buyer.inquiries.write",
    body: inquiryReportCreateSchema,
    rateLimit: "write",
    operationId: "reportInquiry",
    idempotency: "optional",
  },
);
