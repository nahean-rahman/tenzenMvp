// BQT-06 POST accept (ADR-008 item 4; BR-QT-07, BR-RFQ-08, BR-ORD-03/04, CTO D2): one transaction — quotation
// Accepted, RFQ Awarded, siblings Not Selected, order ORD-… in Pending Supplier Acceptance. Idempotency-Key required.
import { route } from "@/server/http/route";
import { acceptQuotation } from "@/server/services/buyer-quotations";
import { quotationParam } from "@/server/services/supplier-quotations";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({
    body: await acceptQuotation(session, quotationParam(params.quotationId), { ip, userAgent }),
  }),
  {
    analyticsEvent: "quotation_accepted",
    auth: "user",
    permission: "buyer.quotations.accept",
    rateLimit: "write",
    operationId: "acceptQuotation",
    idempotency: "required",
  },
);
