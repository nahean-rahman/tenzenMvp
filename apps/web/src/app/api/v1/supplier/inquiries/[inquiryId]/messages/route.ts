// SINQ-03 GET: the thread including the team's internal notes (BR-INQ-09); `supplier.inquiries.view`.
// SINQ-04 POST: reply (→ replied, BR-INQ-03; `inquiry.replied` to the buyer) or internal note (`internal: true`, never
// visible to the buyer); `supplier.inquiries.write`; optional Idempotency-Key; write rate limit 60/min (C11);
// suspended company 403; impersonation 403 (route wrapper).
import { supplierInquiryMessageCreateSchema, tradePageQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { inquiryParam } from "@/server/services/buyer-inquiries";
import { listSupplierInquiryMessages, postSupplierInquiryMessage } from "@/server/services/supplier-inquiries";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params, query }) => ({
    body: await listSupplierInquiryMessages(session, inquiryParam(params.inquiryId), query),
  }),
  { auth: "user", permission: "supplier.inquiries.view", query: tradePageQuerySchema, rateLimit: "read" },
);

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await postSupplierInquiryMessage(session, inquiryParam(params.inquiryId), body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "supplier.inquiries.write",
    body: supplierInquiryMessageCreateSchema,
    rateLimit: "write",
    operationId: "postSupplierInquiryMessage",
    idempotency: "optional",
  },
);
