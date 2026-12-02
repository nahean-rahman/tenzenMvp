// ATRD-11 close an RFQ for a policy violation (live → Removed, ADR-008 trade-state; open quotations per FF_RFQ_CLOSE_RULES).
import { reasonRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { removeRfq } from "@/server/services/admin-trade-actions";
import { rfqParam } from "@/server/services/rfqs";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({ body: await removeRfq(session, rfqParam(params.rfqId), body, { ip, userAgent }) }),
  { auth: "staff", permission: "admin.trade.manage", body: reasonRequestSchema, rateLimit: "write" },
);
