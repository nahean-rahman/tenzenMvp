// ATRD-10 staff note on an inquiry, RFQ or quotation (trade_notes, S7; never shown to buyers or suppliers).
import { noteCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { tradeEntityParam } from "@/server/services/admin-trade";
import { addTradeNote } from "@/server/services/admin-trade-actions";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => {
    const p = tradeEntityParam(params);
    return { status: 201, body: await addTradeNote(session, p.kind, p.entityId, body, { ip, userAgent }) };
  },
  {
    auth: "staff",
    permission: "admin.trade.manage",
    body: noteCreateSchema,
    rateLimit: "write",
    operationId: "adminAddTradeNote",
    idempotency: "optional",
  },
);
