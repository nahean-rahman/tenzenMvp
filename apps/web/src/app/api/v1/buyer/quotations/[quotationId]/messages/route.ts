// BQT-08 GET / BQT-09 POST /api/v1/buyer/quotations/{quotationId}/messages (BR-RFQ-18 proposed, B-71): only while
// FF_RFQ_MESSAGES is on (off → 404 for every caller, flagGate). The buyer side of the RFQ quotation thread: GET
// `buyer.quotations.view`, POST `buyer.quotations.respond` (optional Idempotency-Key, write rate limit, audit
// `quotation.message_sent`, impersonation 403). Drafts (BR-QT-09), inquiry quotations and other companies' → 404.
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
      body: await listQuotationMessages(session, "buyer", quotationParam(params.quotationId), query),
    }),
    { auth: "user", permission: "buyer.quotations.view", query: tradePageQuerySchema, rateLimit: "read" },
  ),
);

export const POST = flagGate(
  "FF_RFQ_MESSAGES",
  route(
    async ({ session, params, body, ip, userAgent }) => ({
      status: 201,
      body: await postQuotationMessage(session, "buyer", quotationParam(params.quotationId), body, { ip, userAgent }),
    }),
    {
      auth: "user",
      permission: "buyer.quotations.respond",
      body: inquiryMessageCreateSchema,
      rateLimit: "write",
      operationId: "postBuyerQuotationMessage",
      idempotency: "optional",
    },
  ),
);
