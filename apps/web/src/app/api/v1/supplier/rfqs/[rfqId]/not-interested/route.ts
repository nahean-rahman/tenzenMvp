// SRFQ-05 POST / SRFQ-06 DELETE /api/v1/supplier/rfqs/{rfqId}/not-interested: Not interested and its undo (B-72).
// SRFQ-06 is proposed (BR-RFQ-19): 404 while FF_RFQ_FEED_RULES is off.
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { rfqParam } from "@/server/services/rfqs";
import { dismissSupplierRfq, undoDismissSupplierRfq } from "@/server/services/supplier-rfqs";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({
    body: await dismissSupplierRfq(session, rfqParam(params.rfqId), { ip, userAgent }),
  }),
  { auth: "user", permission: "supplier.rfqs.write", rateLimit: "write" },
);

export const DELETE = flagGate(
  "FF_RFQ_FEED_RULES",
  route(
    async ({ session, params, ip, userAgent }) => ({
      body: await undoDismissSupplierRfq(session, rfqParam(params.rfqId), { ip, userAgent }),
    }),
    { auth: "user", permission: "supplier.rfqs.write", rateLimit: "write" },
  ),
);
