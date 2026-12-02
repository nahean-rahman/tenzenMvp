// ATRD-12 clear one open flag hit on the record (or a message of this inquiry): open → dismissed.
import { tradeFlagClearRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { tradeFlagParam } from "@/server/services/admin-trade";
import { clearTradeFlag } from "@/server/services/admin-trade-actions";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => {
    const p = tradeFlagParam(params);
    return { body: await clearTradeFlag(session, p.kind, p.entityId, p.flagId, body, { ip, userAgent }) };
  },
  { auth: "staff", permission: "admin.trade.flag", body: tradeFlagClearRequestSchema, optionalBody: true, rateLimit: "write" },
);
