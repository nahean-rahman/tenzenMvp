// SQT-05 submit: draft → submitted (ADR-008 trade-state), RFQ Quotes Received (BR-RFQ-06) / inquiry Quoted (BR-INQ-04).
import { route } from "@/server/http/route";
import { quotationParam, submitQuotation } from "@/server/services/supplier-quotations";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({
    body: await submitQuotation(session, quotationParam(params.quotationId), { ip, userAgent }),
  }),
  { analyticsEvent: "quotation_submitted", auth: "user", permission: "supplier.quotations.write", rateLimit: "write" },
);
