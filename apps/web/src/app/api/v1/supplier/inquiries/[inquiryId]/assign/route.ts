// SINQ-06 POST: assign to an active member of the same supplier company or unassign (BR-INQ-10); another company's
// user → 422 `unavailable`; `supplier.inquiries.write`; audit `inquiry.assigned` / `inquiry.unassigned` (a no-op writes
// none); suspended company 403; impersonation 403 (route wrapper); write rate limit.
import { inquiryAssignRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { inquiryParam } from "@/server/services/buyer-inquiries";
import { assignSupplierInquiry } from "@/server/services/supplier-inquiries";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await assignSupplierInquiry(session, inquiryParam(params.inquiryId), body, { ip, userAgent }),
  }),
  { auth: "user", permission: "supplier.inquiries.write", body: inquiryAssignRequestSchema, rateLimit: "write" },
);
