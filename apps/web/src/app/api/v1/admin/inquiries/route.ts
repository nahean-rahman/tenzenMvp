// ATRD-01 inquiry monitoring list (WF-067): filters, signals unanswered_48h / flagged (+ held, escalated with their flags).
import { adminInquiriesQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listAdminInquiries } from "@/server/services/admin-trade";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listAdminInquiries(session, query) }), {
  auth: "staff",
  permission: "admin.trade.view",
  query: adminInquiriesQuerySchema,
  rateLimit: "read",
});
