// INQ-08 POST: Convert to RFQ (BR-INQ-06): a Draft RFQ prefilled from the inquiry (`source_inquiry_id`) and the inquiry
// → `converted_rfq` through trade-state, audit `rfq.created` + `inquiry.converted_to_rfq`; `buyer.inquiries.write` (and
// `buyer.rfqs.write`); optional Idempotency-Key; write rate limit; impersonation 403 (route wrapper).
import { route } from "@/server/http/route";
import { convertInquiryToRfq, inquiryParam } from "@/server/services/buyer-inquiries";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({
    status: 201,
    body: await convertInquiryToRfq(session, inquiryParam(params.inquiryId), { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "buyer.inquiries.write",
    rateLimit: "write",
    operationId: "convertInquiryToRfq",
    idempotency: "optional",
  },
);
