// PRD-01 list my products with status counts, PRD-02 create a draft (WF-038, WF-040).
import { listSupplierProductsQuerySchema, productInputSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { createSupplierProduct, listSupplierProducts } from "@/server/services/products";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listSupplierProducts(session, query) }), {
  auth: "user",
  permission: "supplier.products.view",
  query: listSupplierProductsQuerySchema,
  rateLimit: "read",
});

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({ status: 201, body: await createSupplierProduct(session, body, { ip, userAgent }) }),
  {
    auth: "user",
    permission: "supplier.products.write",
    body: productInputSchema,
    rateLimit: "write",
    operationId: "createSupplierProduct",
    idempotency: "optional",
  },
);
