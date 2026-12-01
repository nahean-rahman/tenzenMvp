// RTKT-04: reply to my ticket (pending/resolved → assigned; closed read-only while FF_TICKET_CUSTOMER_REOPEN is off).
import { myTicketParamsSchema, myTicketReplySchema } from "@tenzen/shared";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { replyMyTicket } from "@/server/services/tickets";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => {
    const p = myTicketParamsSchema.safeParse(params);
    if (!p.success) throw notFound("Ticket");
    return { status: 201, body: await replyMyTicket(session, p.data.ticketId, body, { ip, userAgent }) };
  },
  {
    auth: "user",
    permission: "support.tickets.own",
    body: myTicketReplySchema,
    rateLimit: "write",
    operationId: "postMyTicketMessage",
    idempotency: "optional",
  },
);
