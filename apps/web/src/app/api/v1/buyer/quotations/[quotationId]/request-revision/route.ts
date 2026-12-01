// BQT-04 POST request revision (BR-QT-05): submitted / revised → revision_requested, note (+ fields with
// FF_QUOTATION_REASON_CODES). Guarded by the status machine (a repeat is 409).
import { quotationRevisionRequestCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { requestQuotationRevision } from "@/server/services/buyer-quotations";
import { quotationParam } from "@/server/services/supplier-quotations";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await requestQuotationRevision(session, quotationParam(params.quotationId), body, { ip, userAgent }),
  }),
  { auth: "user", permission: "buyer.quotations.respond", body: quotationRevisionRequestCreateSchema, rateLimit: "write" },
);
