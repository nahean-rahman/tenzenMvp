// SINQ-07 POST: close the inquiry (BR-INQ-08; open → closed through trade-state, 409 otherwise, audit `inquiry.closed`);
// `supplier.inquiries.write`; guarded idempotency (a repeat is 409); buyer notice only with FF_NOTIFY_TRADE_EVENTS;
// suspended company 403; impersonation 403 (route wrapper); write rate limit.
import { route } from "@/server/http/route";
import { inquiryParam } from "@/server/services/buyer-inquiries";
import { closeSupplierInquiry } from "@/server/services/supplier-inquiries";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({
    body: await closeSupplierInquiry(session, inquiryParam(params.inquiryId), { ip, userAgent }),
  }),
  { auth: "user", permission: "supplier.inquiries.write", rateLimit: "write" },
);
