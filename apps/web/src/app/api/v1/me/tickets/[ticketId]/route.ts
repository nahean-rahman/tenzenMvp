// RTKT-03: my ticket with its public conversation (internal notes never returned, BR-TKT-08; another user's ticket 404).
import { myTicketParamsSchema } from "@tenzen/shared";
import { notFound } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { getMyTicket } from "@/server/services/tickets";

export const dynamic = "force-dynamic";

export const GET = route(
  async ({ session, params }) => {
    const p = myTicketParamsSchema.safeParse(params);
    if (!p.success) throw notFound("Ticket");
    return { body: await getMyTicket(session, p.data.ticketId) };
  },
  { auth: "user", permission: "support.tickets.own", rateLimit: "read" },
);
