// ASUP-05 manual level change (BR-VER-22 proposed, strictest: reason; upgrade only when BR-VER-04 holds).
import { verificationLevelRequestSchema } from "@tenzen/shared";
import { supplierParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { setSupplierLevel } from "@/server/services/admin-suppliers";

export const dynamic = "force-dynamic";

export const PUT = route(
  async ({ session, params, body, ip, userAgent }) => ({ body: await setSupplierLevel(session, supplierParam(params.supplierId), body, { ip, userAgent }) }),
  {
    auth: "staff",
    permission: "admin.suppliers.decide",
    body: verificationLevelRequestSchema,
    rateLimit: "write",
    operationId: "adminSetSupplierLevel",
    idempotency: "optional",
  },
);
