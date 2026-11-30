// BUY-01 view (every buyer role) / BUY-02 edit (Owner only, BR-ACC-14; ADR-005 version, 409 stale_version).
import { buyerCompanyUpdateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { getBuyerCompany, updateBuyerCompany } from "@/server/services/buyer-account";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session }) => ({ body: await getBuyerCompany(session) }), {
  auth: "user",
  permission: "buyer.company.view",
  rateLimit: "read",
});

export const PATCH = route(
  async ({ session, body, ip, userAgent }) => ({ body: await updateBuyerCompany(session, body, { ip, userAgent }) }),
  {
    auth: "user",
    permission: "buyer.company.manage",
    body: buyerCompanyUpdateSchema,
    rateLimit: "write",
    operationId: "updateBuyerCompany",
    idempotency: "optional",
  },
);
