// SFIN-06 GET /api/v1/supplier/finance/ledger: WF-053 debit / credit ledger with running balance (BR-FIN-19 approved
// D-31, B-18); 404 unless FF_BANK_RECONCILIATION is on.
import { listSupplierLedgerQuerySchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { listSupplierLedger } from "@/server/services/finance/supplier-finance";

export const dynamic = "force-dynamic";

export const GET = flagGate(
  "FF_BANK_RECONCILIATION",
  route(async ({ session, query }) => ({ body: await listSupplierLedger(session, query) }), {
    auth: "user",
    permission: "supplier.finance.view",
    query: listSupplierLedgerQuerySchema,
    rateLimit: "read",
  }),
);
