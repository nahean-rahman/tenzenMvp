// SQT-13 GET / SQT-14 POST /api/v1/supplier/quotations/{quotationId}/messages (BR-RFQ-18 proposed, B-71): only while
// FF_RFQ_MESSAGES is on (off → 404 for every caller, flagGate). The supplier side of the RFQ quotation thread: GET
// `supplier.quotations.view`, POST `supplier.quotations.write` (optional Idempotency-Key, write rate limit, audit
// `quotation.message_sent`, suspended company 403, impersonation 403). Inquiry quotations and drafts → 404.
import { inquiryMessageCreateSchema, tradePageQuerySchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { listQuotationMessages, postQuotationMessage } from "@/server/services/quotation-threads";
import { quotationParam } from "@/server/services/supplier-quotations";

export const dynamic = "force-dynamic";

export const GET = flagGate(
  "FF_RFQ_MESSAGES",
  route(
    async ({ session, params, query }) => ({
      body: await listQuotationMessages(session, "supplier", quotationParam(params.quotationId), query),
    }),
    { auth: "user", permission: "supplier.quotations.view", query: tradePageQuerySchema, rateLimit: "read" },
  ),
);

export const POST = flagGate(
  "FF_RFQ_MESSAGES",
  route(
    async ({ session, params, body, ip, userAgent }) => ({
      status: 201,
      body: await postQuotationMessage(session, "supplier", quotationParam(params.quotationId), body, { ip, userAgent }),
    }),
    {
      auth: "user",
      permission: "supplier.quotations.write",
      body: inquiryMessageCreateSchema,
      rateLimit: "write",
      operationId: "postSupplierQuotationMessage",
      idempotency: "optional",
    },
  ),
);
