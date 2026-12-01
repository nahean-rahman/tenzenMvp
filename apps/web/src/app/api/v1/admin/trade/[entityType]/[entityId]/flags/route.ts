// ATRD-07 manual trade flag (spam, off-platform payment, abusive) on an inquiry, RFQ or quotation (flag_hits, S6).
import { tradeFlagCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { tradeEntityParam } from "@/server/services/admin-trade";
import { flagTradeRecord } from "@/server/services/admin-trade-actions";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => {
    const p = tradeEntityParam(params);
    return { status: 201, body: await flagTradeRecord(session, p.kind, p.entityId, body, { ip, userAgent }) };
  },
  {
    auth: "staff",
    permission: "admin.trade.flag",
    body: tradeFlagCreateSchema,
    rateLimit: "write",
    operationId: "adminFlagTradeRecord",
    idempotency: "optional",
  },
);
