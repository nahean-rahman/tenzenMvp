// TKT-15 ticket escalations for the caller's team (Super Admin and Support: all; BR-TKT-07, B-96).
import { supportListEscalationsQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listEscalations } from "@/server/services/support/escalations";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listEscalations(session, query) }), {
  auth: "staff",
  permission: "support.tickets.work",
  query: supportListEscalationsQuerySchema,
  rateLimit: "read",
});
