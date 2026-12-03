// STL-01 GET / STL-02 POST /api/v1/admin/finance/settlements (WF-071 / WF-102; CTO D5, ADR-011 item 5).
import { adminListSettlementsQuerySchema, settlementCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { createAdminSettlement, listAdminSettlements } from "@/server/services/finance/settlements";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listAdminSettlements(session, query) }), {
  auth: "staff",
  permission: "admin.finance.view",
  query: adminListSettlementsQuerySchema,
  rateLimit: "read",
});

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({ status: 201, body: await createAdminSettlement(session, body, { ip, userAgent }) }),
  {
    auth: "staff",
    permission: "admin.finance.settle",
    body: settlementCreateSchema,
    rateLimit: "write",
    operationId: "adminCreateSettlement",
    idempotency: "required",
  },
);
