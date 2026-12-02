// INQ-09 POST: close the inquiry (BR-INQ-08; open → closed through trade-state, 409 otherwise, audit `inquiry.closed`);
// `buyer.inquiries.write`; guarded idempotency (a repeat is 409); write rate limit; impersonation 403 (route wrapper).
import { route } from "@/server/http/route";
import { closeBuyerInquiry, inquiryParam } from "@/server/services/buyer-inquiries";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({
    body: await closeBuyerInquiry(session, inquiryParam(params.inquiryId), { ip, userAgent }),
  }),
  { auth: "user", permission: "buyer.inquiries.write", rateLimit: "write" },
);
