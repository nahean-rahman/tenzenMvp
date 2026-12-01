// BQT-03 POST shortlist (BR-RFQ-07: RFQ quotes_received → shortlisted) and BQT-07 DELETE un-shortlist (proposed,
// FF_QUOTATION_REASON_CODES, B-74: 404 while off). Guarded by the status machine (a repeat is 409).
import { route } from "@/server/http/route";
import { notFound } from "@/server/http/errors";
import { isEnabled } from "@/server/flags";
import { shortlistQuotation, unshortlistQuotation } from "@/server/services/buyer-quotations";
import { quotationParam } from "@/server/services/supplier-quotations";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({
    body: await shortlistQuotation(session, quotationParam(params.quotationId), { ip, userAgent }),
  }),
  { auth: "user", permission: "buyer.quotations.respond", rateLimit: "write" },
);

export const DELETE = route(
  async ({ session, params, ip, userAgent }) => {
    if (!(await isEnabled("FF_QUOTATION_REASON_CODES"))) throw notFound("Resource");
    return { body: await unshortlistQuotation(session, quotationParam(params.quotationId), { ip, userAgent }) };
  },
  { auth: "user", permission: "buyer.quotations.respond", rateLimit: "write" },
);
