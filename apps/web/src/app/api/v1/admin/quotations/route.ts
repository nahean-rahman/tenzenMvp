// ATRD-05 quotation monitoring list (WF-067): head quotations of every status, filters, signal flagged (+ escalated).
import { adminQuotationsQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listAdminQuotations } from "@/server/services/admin-trade";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listAdminQuotations(session, query) }), {
  auth: "staff",
  permission: "admin.trade.view",
  query: adminQuotationsQuerySchema,
  rateLimit: "read",
});
