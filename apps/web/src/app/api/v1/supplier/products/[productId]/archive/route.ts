// PRD-06 archive (Owner, Manager; spec 12 supplier.products.manage).
import { reasonRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { productParam } from "@/server/services/product-params";
import { archiveSupplierProduct } from "@/server/services/products";

export const dynamic = "force-dynamic";

/** ReasonRequest is optional here: no body (or `{}`) archives without a reason. */
const archiveRequestSchema = reasonRequestSchema.partial();

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await archiveSupplierProduct(session, productParam(params.productId), body, { ip, userAgent }),
  }),
  { auth: "user", permission: "supplier.products.manage", body: archiveRequestSchema, optionalBody: true, rateLimit: "write" },
);
