// ATRD-14 close held content with a reason (BR-ADM-16 proposed, B-70): served only while FF_TRADE_HOLD is on, else 404.
import { reasonRequestSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { tradeHoldParam } from "@/server/services/admin-trade";
import { closeHeld } from "@/server/services/admin-trade-actions";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_TRADE_HOLD",
  route(
    async ({ session, params, body, ip, userAgent }) => {
      const p = tradeHoldParam(params);
      return { body: await closeHeld(session, p.kind, p.entityId, body, { ip, userAgent }) };
    },
    { auth: "staff", permission: "admin.trade.manage", body: reasonRequestSchema, rateLimit: "write" },
  ),
);
