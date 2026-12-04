// TKT-02 ticket list / saved views / queue (WF-078, WF-080; category-scoped for verification and moderator) and
// TKT-03 create on behalf of a requester (Super Admin, Support; BR-TKT-12 channels).
import { supportListTicketsQuerySchema, supportTicketCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { createSupportTicket, listSupportTickets } from "@/server/services/support/tickets";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listSupportTickets(session, query) }), {
  auth: "staff",
  permission: "support.tickets.view",
  query: supportListTicketsQuerySchema,
  rateLimit: "read",
});

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({ status: 201, body: await createSupportTicket(session, body, { ip, userAgent }) }),
  {
    auth: "staff",
    permission: "support.tickets.manage",
    body: supportTicketCreateSchema,
    rateLimit: "write",
    operationId: "supportCreateTicket",
    idempotency: "optional",
  },
);
