// SRFQ-03 PUT / SRFQ-04 DELETE /api/v1/supplier/rfqs/{rfqId}/saved: save / unsave for the calling user (saved_items).
import { route } from "@/server/http/route";
import { rfqParam } from "@/server/services/rfqs";
import { saveSupplierRfq, unsaveSupplierRfq } from "@/server/services/supplier-rfqs";

export const dynamic = "force-dynamic";

export const PUT = route(
  async ({ session, params, ip, userAgent }) => ({
    body: await saveSupplierRfq(session, rfqParam(params.rfqId), { ip, userAgent }),
  }),
  { auth: "user", permission: "supplier.rfqs.write", rateLimit: "write" },
);

export const DELETE = route(
  async ({ session, params, ip, userAgent }) => ({
    body: await unsaveSupplierRfq(session, rfqParam(params.rfqId), { ip, userAgent }),
  }),
  { auth: "user", permission: "supplier.rfqs.write", rateLimit: "write" },
);
