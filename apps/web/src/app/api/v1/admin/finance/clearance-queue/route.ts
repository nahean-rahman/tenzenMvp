// PAY-04 GET /api/v1/admin/finance/clearance-queue (WF-071): the CTO D2 predicate at read time (eligible / upcoming /
// blocked); no job has to run for it to be right.
import { adminListClearanceQueueQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listClearanceQueue } from "@/server/services/finance/payments";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listClearanceQueue(session, query) }), {
  auth: "staff",
  permission: "admin.finance.view",
  query: adminListClearanceQueueQuerySchema,
  rateLimit: "read",
});
