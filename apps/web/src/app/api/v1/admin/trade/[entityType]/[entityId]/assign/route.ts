// ATRD-09 assign (or clear with null) the staff member on the record's trade case.
import { inquiryAssignRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { tradeEntityParam } from "@/server/services/admin-trade";
import { assignTradeRecord } from "@/server/services/admin-trade-actions";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => {
    const p = tradeEntityParam(params);
    return { body: await assignTradeRecord(session, p.kind, p.entityId, body, { ip, userAgent }) };
  },
  { auth: "staff", permission: "admin.trade.manage", body: inquiryAssignRequestSchema, rateLimit: "write" },
);
