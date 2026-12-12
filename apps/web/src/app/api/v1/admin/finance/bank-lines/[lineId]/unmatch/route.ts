// STL-16 POST /api/v1/admin/finance/bank-lines/{lineId}/unmatch: undo a bank-line match (B-18); 404 unless
// FF_BANK_RECONCILIATION is on.
import { bankLineUnmatchRequestSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { unmatchBankLine } from "@/server/services/finance/reconciliation";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_BANK_RECONCILIATION",
  route(
    async ({ session, params, body, ip, userAgent }) => ({
      body: await unmatchBankLine(session, uuidParam(params.lineId, "Bank line"), body, { ip, userAgent }),
    }),
    {
      auth: "staff",
      permission: "admin.finance.settle",
      body: bankLineUnmatchRequestSchema,
      rateLimit: "write",
      operationId: "adminUnmatchBankLine",
      idempotency: "optional",
    },
  ),
);
