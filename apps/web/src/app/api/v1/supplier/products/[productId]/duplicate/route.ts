// PRD-09 duplicate into a new draft.
import { route } from "@/server/http/route";
import { productParam } from "@/server/services/product-params";
import { duplicateSupplierProduct } from "@/server/services/products";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({
    status: 201, body: await duplicateSupplierProduct(session, productParam(params.productId), { ip, userAgent }),
  }),
  { auth: "user", permission: "supplier.products.write", rateLimit: "write", operationId: "duplicateSupplierProduct", idempotency: "optional" },
);
