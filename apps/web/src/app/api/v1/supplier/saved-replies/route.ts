// SINQ-09 GET / SINQ-10 POST /api/v1/supplier/saved-replies (BR-INQ-17 proposed, B-73): only while FF_SAVED_REPLIES is
// on (off → 404 for every caller, flagGate); `supplier.inquiries.write`; at most 20 per company (21st → 409
// `limit_reached`); audit `saved_reply.created`; suspended company 403; impersonation 403 (route wrapper).
import { savedReplyCreateSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { createSavedReply, listSavedReplies } from "@/server/services/saved-replies";

export const dynamic = "force-dynamic";

export const GET = flagGate(
  "FF_SAVED_REPLIES",
  route(async ({ session }) => ({ body: await listSavedReplies(session) }), {
    auth: "user",
    permission: "supplier.inquiries.write",
    rateLimit: "read",
  }),
);

export const POST = flagGate(
  "FF_SAVED_REPLIES",
  route(
    async ({ session, body, ip, userAgent }) => ({ status: 201, body: await createSavedReply(session, body, { ip, userAgent }) }),
    {
      auth: "user",
      permission: "supplier.inquiries.write",
      body: savedReplyCreateSchema,
      rateLimit: "write",
      operationId: "createSupplierSavedReply",
      idempotency: "optional",
    },
  ),
);
