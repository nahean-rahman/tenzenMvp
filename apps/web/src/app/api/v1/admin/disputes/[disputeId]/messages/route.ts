// ADSP-10 GET the 3-way thread with internal notes (WF-108), ADSP-11 POST a message or an internal note (BR-DSP-07).
import { adminListDisputeMessagesQuerySchema, disputeStaffMessageCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { disputeParam, listAdminDisputeMessages, postAdminDisputeMessage } from "@/server/services/disputes";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params, query }) => ({ body: await listAdminDisputeMessages(session, disputeParam(params.disputeId), query) }),
  { auth: "staff", permission: "admin.disputes.view", query: adminListDisputeMessagesQuerySchema, rateLimit: "read" },
);

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await postAdminDisputeMessage(session, disputeParam(params.disputeId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.disputes.manage",
    body: disputeStaffMessageCreateSchema,
    rateLimit: "write",
    operationId: "adminPostDisputeMessage",
    idempotency: "optional",
  },
);
