// SRFQ-02 GET /api/v1/supplier/rfqs/{rfqId}: RFQ detail for suppliers, buyer summary without contact (BR-RFQ-13).
import { route } from "@/server/http/route";
import { rfqParam } from "@/server/services/rfqs";
import { getSupplierRfq } from "@/server/services/supplier-rfqs";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, params }) => ({ body: await getSupplierRfq(session, rfqParam(params.rfqId)) }), {
  auth: "user",
  permission: "supplier.rfqs.view",
  rateLimit: "read",
});
