// PRD-07 unarchive → Draft (Approved behind FF_PRODUCT_LIFECYCLE_EXT, BR-PRD-14).
import { route } from "@/server/http/route";
import { productParam } from "@/server/services/product-params";
import { unarchiveSupplierProduct } from "@/server/services/products";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({
    body: await unarchiveSupplierProduct(session, productParam(params.productId), { ip, userAgent }),
  }),
  { auth: "user", permission: "supplier.products.manage", rateLimit: "write" },
);
