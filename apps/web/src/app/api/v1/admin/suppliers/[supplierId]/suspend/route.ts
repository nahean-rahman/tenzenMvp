// ASUP-03 suspend a supplier with a reason (BR-SUP-01, BR-SUP-05); members notified.
import { reasonRequestSchema } from "@tenzen/shared";
import { supplierParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { suspendSupplier } from "@/server/services/admin-suppliers";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({ body: await suspendSupplier(session, supplierParam(params.supplierId), body, { ip, userAgent }) }),
  { auth: "staff", permission: "admin.suppliers.decide", body: reasonRequestSchema, rateLimit: "write" },
);
