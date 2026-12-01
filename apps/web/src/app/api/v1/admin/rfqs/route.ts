// ATRD-03 RFQ monitoring list (WF-067): filters, signals zero_quotes_72h / flagged (+ held, escalated with their flags).
import { adminRfqsQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listAdminRfqs } from "@/server/services/admin-trade";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listAdminRfqs(session, query) }), {
  auth: "staff",
  permission: "admin.trade.view",
  query: adminRfqsQuerySchema,
  rateLimit: "read",
});
