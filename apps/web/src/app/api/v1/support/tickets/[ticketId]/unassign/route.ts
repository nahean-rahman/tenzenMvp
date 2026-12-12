// TKT-17 unassign (Assigned → Open, back to the queue; B-30 update, approved D-31). Support managers only.
import { ticketUnassignRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { ticketIdParam } from "@/server/services/support/common";
import { unassignSupportTicket } from "@/server/services/support/tickets";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({ body: await unassignSupportTicket(session, ticketIdParam(params.ticketId), body, { ip, userAgent }) }),
  { auth: "staff", permission: "support.tickets.manage", body: ticketUnassignRequestSchema, rateLimit: "write" },
);
