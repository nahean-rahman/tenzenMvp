// TKT-13 bulk assign / priority / merge / close (BR-TKT-15): each ticket in its own transaction with the single-ticket
// rules; per-ticket results.
import { ticketBulkRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { bulkSupportTickets } from "@/server/services/support/tickets";

export const dynamic = "force-dynamic";

export const POST = route(async ({ session, body, ip, userAgent }) => ({ body: await bulkSupportTickets(session, body, { ip, userAgent }) }), {
  auth: "staff",
  permission: "support.tickets.manage",
  body: ticketBulkRequestSchema,
  rateLimit: "write",
});
