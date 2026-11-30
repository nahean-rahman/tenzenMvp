// RTKT-01 my tickets / RTKT-02 create a ticket (buyer and supplier roles, `support.tickets.own`; staff-only 403).
import { myTicketCreateSchema, myTicketsQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { createMyTicket, listMyTickets } from "@/server/services/tickets";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listMyTickets(session, query) }), {
  auth: "user",
  permission: "support.tickets.own",
  query: myTicketsQuerySchema,
  rateLimit: "read",
});

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({
    status: 201,
    body: await createMyTicket(session, body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "support.tickets.own",
    body: myTicketCreateSchema,
    rateLimit: "write",
    operationId: "createMyTicket",
    idempotency: "optional",
  },
);
