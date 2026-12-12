// STL-11 GET / STL-12 POST /api/v1/admin/finance/adjustments: manual ledger adjustments (BR-FIN-19 approved D-31, B-18);
// 404 unless FF_BANK_RECONCILIATION is on.
import { adminListAdjustmentsQuerySchema, ledgerAdjustmentCreateSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { listAdjustments, postAdjustment } from "@/server/services/finance/reconciliation";

export const dynamic = "force-dynamic";

export const GET = flagGate(
  "FF_BANK_RECONCILIATION",
  route(async ({ session, query }) => ({ body: await listAdjustments(session, query) }), {
    auth: "staff",
    permission: "admin.finance.view",
    query: adminListAdjustmentsQuerySchema,
    rateLimit: "read",
  }),
);

export const POST = flagGate(
  "FF_BANK_RECONCILIATION",
  route(async ({ session, body, ip, userAgent }) => ({ status: 201, body: await postAdjustment(session, body, { ip, userAgent }) }), {
    auth: "staff",
    permission: "admin.finance.settle",
    body: ledgerAdjustmentCreateSchema,
    rateLimit: "write",
    operationId: "adminPostLedgerAdjustment",
    idempotency: "required",
  }),
);
