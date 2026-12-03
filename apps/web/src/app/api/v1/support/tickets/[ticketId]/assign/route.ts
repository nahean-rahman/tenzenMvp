// TKT-06 assign (Open → Assigned, BR-TKT-10; reassignment is a guarded non-status update). Manual only (B-30).
import { ticketAssignRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { ticketIdParam } from "@/server/services/support/common";
import { assignSupportTicket } from "@/server/services/support/tickets";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({ body: await assignSupportTicket(session, ticketIdParam(params.ticketId), body, { ip, userAgent }) }),
  { auth: "staff", permission: "support.tickets.manage", body: ticketAssignRequestSchema, rateLimit: "write" },
);
