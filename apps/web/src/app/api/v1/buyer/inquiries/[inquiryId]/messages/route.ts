// INQ-04 GET: the thread (internal notes never returned, held supplier messages hidden); `buyer.inquiries.view`.
// INQ-05 POST: send a message (attachments, D-09 message rules, BR-NOT-21 behind FF_NOTIFY_INQUIRY_MESSAGES);
// `buyer.inquiries.write`; optional Idempotency-Key; write rate limit 60/min (C11); impersonation 403 (route wrapper).
import { inquiryMessageCreateSchema, tradePageQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { inquiryParam, listBuyerInquiryMessages, postBuyerInquiryMessage } from "@/server/services/buyer-inquiries";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params, query }) => ({
    body: await listBuyerInquiryMessages(session, inquiryParam(params.inquiryId), query),
  }),
  { auth: "user", permission: "buyer.inquiries.view", query: tradePageQuerySchema, rateLimit: "read" },
);

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await postBuyerInquiryMessage(session, inquiryParam(params.inquiryId), body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "buyer.inquiries.write",
    body: inquiryMessageCreateSchema,
    rateLimit: "write",
    operationId: "postBuyerInquiryMessage",
    idempotency: "optional",
  },
);
