// STL-15 POST /api/v1/admin/finance/bank-lines/{lineId}/match: match a bank line by hand (B-18); 404 unless
// FF_BANK_RECONCILIATION is on.
import { bankLineMatchRequestSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { matchBankLine } from "@/server/services/finance/reconciliation";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_BANK_RECONCILIATION",
  route(
    async ({ session, params, body, ip, userAgent }) => ({
      body: await matchBankLine(session, uuidParam(params.lineId, "Bank line"), body, { ip, userAgent }),
    }),
    {
      auth: "staff",
      permission: "admin.finance.settle",
      body: bankLineMatchRequestSchema,
      rateLimit: "write",
      operationId: "adminMatchBankLine",
      idempotency: "optional",
    },
  ),
);
