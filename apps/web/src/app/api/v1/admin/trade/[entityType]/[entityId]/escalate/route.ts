// ATRD-08 escalate a trade case (BR-ADM-15 proposed, B-75): served only while FF_TRADE_ESCALATION is on, else 404.
import { reasonRequestSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { tradeEntityParam } from "@/server/services/admin-trade";
import { escalateTradeRecord } from "@/server/services/admin-trade-actions";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_TRADE_ESCALATION",
  route(
    async ({ session, params, body, ip, userAgent }) => {
      const p = tradeEntityParam(params);
      return { body: await escalateTradeRecord(session, p.kind, p.entityId, body, { ip, userAgent }) };
    },
    { auth: "staff", permission: "admin.trade.manage", body: reasonRequestSchema, rateLimit: "write" },
  ),
);
