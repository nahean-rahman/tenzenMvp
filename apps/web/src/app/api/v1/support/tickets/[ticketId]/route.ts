// TKT-04 ticket detail (WF-079; scoped; no finance amounts, BR-TKT-11) and TKT-05 priority / category / related
// (priority `support.tickets.manage`, the rest `support.tickets.work`; version-guarded, BR-GEN-12).
import { supportTicketUpdateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { ticketIdParam } from "@/server/services/support/common";
import { getSupportTicket, updateSupportTicket } from "@/server/services/support/tickets";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, params }) => ({ body: await getSupportTicket(session, ticketIdParam(params.ticketId)) }), {
  auth: "staff",
  permission: "support.tickets.view",
  rateLimit: "read",
});

export const PATCH = route(
  async ({ session, params, body, ip, userAgent }) => ({ body: await updateSupportTicket(session, ticketIdParam(params.ticketId), body, { ip, userAgent }) }),
  { auth: "staff", permission: "support.tickets.work", body: supportTicketUpdateSchema, rateLimit: "write" },
);
