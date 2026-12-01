// INQ-07 POST: ask the supplier for a quotation (BR-INQ-05; status unchanged, `inquiry.received` quote-request notice);
// `buyer.inquiries.write`; optional Idempotency-Key; write rate limit; impersonation 403 (route wrapper).
import { route } from "@/server/http/route";
import { inquiryParam, requestInquiryQuotation } from "@/server/services/buyer-inquiries";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({
    body: await requestInquiryQuotation(session, inquiryParam(params.inquiryId), { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "buyer.inquiries.write",
    rateLimit: "write",
    operationId: "requestInquiryQuotation",
    idempotency: "optional",
  },
);
