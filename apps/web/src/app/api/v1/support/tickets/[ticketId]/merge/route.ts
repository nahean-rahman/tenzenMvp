// TKT-11 merge into another ticket (closed as Duplicate, scope §5 M9; both tickets locked ascending).
import { ticketMergeRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { ticketIdParam } from "@/server/services/support/common";
import { mergeSupportTicket } from "@/server/services/support/tickets";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({ body: await mergeSupportTicket(session, ticketIdParam(params.ticketId), body, { ip, userAgent }) }),
  { auth: "staff", permission: "support.tickets.manage", body: ticketMergeRequestSchema, rateLimit: "write" },
);
