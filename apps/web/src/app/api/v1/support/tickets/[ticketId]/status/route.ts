// TKT-07 change status: pending / resume / resolve (type + summary, BR-TKT-04) with `.work`, close with `.manage`.
import { ticketStatusChangeSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { ticketIdParam } from "@/server/services/support/common";
import { changeSupportTicketStatus } from "@/server/services/support/tickets";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({ body: await changeSupportTicketStatus(session, ticketIdParam(params.ticketId), body, { ip, userAgent }) }),
  { auth: "staff", permission: "support.tickets.work", body: ticketStatusChangeSchema, rateLimit: "write" },
);
