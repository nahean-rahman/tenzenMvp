// INV-09 GET / INV-10 POST /api/v1/buyer/payment-receipts: proposed (BR-FIN-09, B-19); 404 unless FF_PAYMENT_RECEIPTS.
import { listBuyerPaymentReceiptsQuerySchema, paymentReceiptCreateSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { createBuyerPaymentReceipt, listBuyerPaymentReceipts } from "@/server/services/finance/invoices";

export const dynamic = "force-dynamic";

export const GET = flagGate(
  "FF_PAYMENT_RECEIPTS",
  route(async ({ session, query }) => ({ body: await listBuyerPaymentReceipts(session, query) }), {
    auth: "user",
    permission: "buyer.finance.view",
    query: listBuyerPaymentReceiptsQuerySchema,
    rateLimit: "read",
  }),
);

export const POST = flagGate(
  "FF_PAYMENT_RECEIPTS",
  route(async ({ session, body, ip, userAgent }) => ({ status: 201, body: await createBuyerPaymentReceipt(session, body, { ip, userAgent }) }), {
    auth: "user",
    permission: "buyer.finance.manage",
    body: paymentReceiptCreateSchema,
    rateLimit: "write",
    operationId: "uploadBuyerPaymentReceipt",
    idempotency: "required",
  }),
);
