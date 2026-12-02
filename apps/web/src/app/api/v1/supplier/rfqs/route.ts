// SRFQ-01 GET /api/v1/supplier/rfqs: the RFQ marketplace feed (WF-046, 05 §8; Matching / All, saved, hidden, filters).
import { supplierRfqsQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listSupplierRfqs } from "@/server/services/supplier-rfqs";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listSupplierRfqs(session, query) }), {
  auth: "user",
  permission: "supplier.rfqs.view",
  query: supplierRfqsQuerySchema,
  rateLimit: "read",
});
