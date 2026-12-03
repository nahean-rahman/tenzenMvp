// TKT-16 close a ticket escalation with a note (target team member or Super Admin).
import { ticketEscalationCloseSchema } from "@tenzen/shared";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { closeEscalation } from "@/server/services/support/escalations";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({ body: await closeEscalation(session, uuidParam(params.escalationId, "Escalation"), body, { ip, userAgent }) }),
  { auth: "staff", permission: "support.tickets.work", body: ticketEscalationCloseSchema, rateLimit: "write" },
);
