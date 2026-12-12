// STL-13 POST /api/v1/admin/finance/bank-statements: import a CSV bank statement (BR-FIN-19 approved D-31, B-18; no
// automatic matching); 404 unless FF_BANK_RECONCILIATION is on.
import { bankStatementImportRequestSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { importBankStatement } from "@/server/services/finance/reconciliation";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_BANK_RECONCILIATION",
  route(async ({ session, body, ip, userAgent }) => ({ status: 201, body: await importBankStatement(session, body, { ip, userAgent }) }), {
    auth: "staff",
    permission: "admin.finance.settle",
    body: bankStatementImportRequestSchema,
    rateLimit: "write",
    operationId: "adminImportBankStatement",
    idempotency: "required",
  }),
);
