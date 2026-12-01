// SINQ-02 GET: inquiry detail with buyer information (WF-045); `supplier.inquiries.view`; another company's, deleted or
// held inquiry → 404 (trade-access); read rate limit.
import { route } from "@/server/http/route";
import { inquiryParam } from "@/server/services/buyer-inquiries";
import { getSupplierInquiry } from "@/server/services/supplier-inquiries";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params }) => ({ body: await getSupplierInquiry(session, inquiryParam(params.inquiryId)) }),
  { auth: "user", permission: "supplier.inquiries.view", rateLimit: "read" },
);
