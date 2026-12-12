// SINQ-05 POST: mark the buyer messages of the thread read; `supplier.inquiries.view`; no audit row for the
// receipt (BR-GEN-24, B-76, approved D-31); sent → awaiting_supplier only with FF_INQUIRY_STATUS_AUTOMATION (B-05);
// impersonation 403 (route wrapper); write rate limit.
import { route } from "@/server/http/route";
import { inquiryParam } from "@/server/services/buyer-inquiries";
import { markSupplierInquiryRead } from "@/server/services/supplier-inquiries";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({
    body: await markSupplierInquiryRead(session, inquiryParam(params.inquiryId), { ip, userAgent }),
  }),
  { auth: "user", permission: "supplier.inquiries.view", rateLimit: "write" },
);
