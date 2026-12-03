// TKT-08 conversation incl. internal notes and merged tickets' messages; TKT-09 reply / internal note (BR-TKT-08:
// notes never reach the requester and notify nobody; the first staff reply records the first response).
import { supportListTicketMessagesQuerySchema, supportTicketMessageCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { ticketIdParam } from "@/server/services/support/common";
import { listSupportTicketMessages, postSupportTicketMessage } from "@/server/services/support/tickets";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params, query }) => ({ body: await listSupportTicketMessages(session, ticketIdParam(params.ticketId), query) }),
  { auth: "staff", permission: "support.tickets.view", query: supportListTicketMessagesQuerySchema, rateLimit: "read" },
);

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({ status: 201, body: await postSupportTicketMessage(session, ticketIdParam(params.ticketId), body, { ip, userAgent }) }),
  {
    auth: "staff",
    permission: "support.tickets.work",
    body: supportTicketMessageCreateSchema,
    rateLimit: "write",
    operationId: "supportPostTicketMessage",
    idempotency: "optional",
  },
);
