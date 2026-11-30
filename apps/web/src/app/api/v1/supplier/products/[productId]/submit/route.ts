// PRD-05 submit a product or its revision for moderation (flag rules evaluated, D-09; BR-PRD-17 flag).
import { route } from "@/server/http/route";
import { productParam } from "@/server/services/product-params";
import { submitSupplierProduct } from "@/server/services/products";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({
    body: await submitSupplierProduct(session, productParam(params.productId), { ip, userAgent }),
  }),
  { auth: "user", permission: "supplier.products.write", rateLimit: "write" },
);
