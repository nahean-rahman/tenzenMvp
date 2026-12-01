// ATRD-13 release held content (BR-ADM-16 proposed, B-70): served only while FF_TRADE_HOLD is on, else 404.
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { tradeHoldParam } from "@/server/services/admin-trade";
import { releaseHeld } from "@/server/services/admin-trade-actions";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_TRADE_HOLD",
  route(
    async ({ session, params, ip, userAgent }) => {
      const p = tradeHoldParam(params);
      return { body: await releaseHeld(session, p.kind, p.entityId, { ip, userAgent }) };
    },
    { auth: "staff", permission: "admin.trade.manage", rateLimit: "write" },
  ),
);
