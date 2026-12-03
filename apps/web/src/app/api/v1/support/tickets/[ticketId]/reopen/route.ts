// TKT-12 reopen (Resolved, or Closed within 30 days → Assigned; later → new linked ticket 201; BR-TKT-06).
import { ticketReopenRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { ticketIdParam } from "@/server/services/support/common";
import { reopenSupportTicket } from "@/server/services/support/tickets";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => reopenSupportTicket(session, ticketIdParam(params.ticketId), body, { ip, userAgent }),
  { auth: "staff", permission: "support.tickets.manage", body: ticketReopenRequestSchema, optionalBody: true, rateLimit: "write" },
);
