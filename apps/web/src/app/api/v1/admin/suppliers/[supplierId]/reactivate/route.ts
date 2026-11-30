// ASUP-04 reactivate a suspended supplier with a reason; members notified.
import { reasonRequestSchema } from "@tenzen/shared";
import { supplierParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { reactivateSupplier } from "@/server/services/admin-suppliers";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({ body: await reactivateSupplier(session, supplierParam(params.supplierId), body, { ip, userAgent }) }),
  { auth: "staff", permission: "admin.suppliers.decide", body: reasonRequestSchema, rateLimit: "write" },
);
