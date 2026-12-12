// STL-14 GET /api/v1/admin/finance/bank-lines: imported bank-statement lines (B-18); 404 unless FF_BANK_RECONCILIATION.
import { adminListBankLinesQuerySchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { listBankLines } from "@/server/services/finance/reconciliation";

export const dynamic = "force-dynamic";

export const GET = flagGate(
  "FF_BANK_RECONCILIATION",
  route(async ({ session, query }) => ({ body: await listBankLines(session, query) }), {
    auth: "staff",
    permission: "admin.finance.view",
    query: adminListBankLinesQuerySchema,
    rateLimit: "read",
  }),
);
