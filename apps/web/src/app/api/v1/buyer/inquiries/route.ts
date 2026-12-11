// INQ-01 POST /api/v1/buyer/inquiries: send an inquiry (CTO decision D1; WF-001, WF-005…009). Guests 401 (the UI shows
// the auth modal and resumes, BR-AUTH-16); `buyer.inquiries.write` (buyer Owner / Manager) else 403; optional
// Idempotency-Key; write rate limit; audit `inquiry.created`.
// INQ-02 GET: the buyer company's inquiries (tabs, status, search, counts); `buyer.inquiries.view`; read rate limit.
import { buyerInquiriesQuerySchema, inquiryCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listBuyerInquiries } from "@/server/services/buyer-inquiries";
import { createInquiry } from "@/server/services/inquiries";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({
    status: 201,
    body: await createInquiry(session, body, { ip, userAgent }),
  }),
  {
    analyticsEvent: "inquiry_sent",
    auth: "user",
    permission: "buyer.inquiries.write",
    body: inquiryCreateSchema,
    rateLimit: "write",
    operationId: "createInquiry",
    idempotency: "optional",
  },
);

export const GET = route(async ({ session, query }) => ({ body: await listBuyerInquiries(session, query) }), {
  auth: "user",
  permission: "buyer.inquiries.view",
  query: buyerInquiriesQuerySchema,
  rateLimit: "read",
});
