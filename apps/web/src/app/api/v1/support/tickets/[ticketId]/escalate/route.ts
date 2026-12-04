// TKT-10 escalate to Operations / Finance / Verification / Disputes (BR-TKT-07 linked case; notices only with FF_ESCALATION_ROUTING, B-96).
import { ticketEscalateRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { ticketIdParam } from "@/server/services/support/common";
import { escalateSupportTicket } from "@/server/services/support/tickets";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({ status: 201, body: await escalateSupportTicket(session, ticketIdParam(params.ticketId), body, { ip, userAgent }) }),
  { auth: "staff", permission: "support.tickets.work", body: ticketEscalateRequestSchema, rateLimit: "write" },
);
