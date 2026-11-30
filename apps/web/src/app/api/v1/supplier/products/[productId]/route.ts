// PRD-03 product detail, PRD-04 edit (live products edit a working revision; ADR-005), PRD-08 delete a draft.
import { productUpdateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { productParam } from "@/server/services/product-params";
import { deleteSupplierProduct, getSupplierProduct, updateSupplierProduct } from "@/server/services/products";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, params }) => ({ body: await getSupplierProduct(session, productParam(params.productId)) }), {
  auth: "user",
  permission: "supplier.products.view",
  rateLimit: "read",
});

export const PATCH = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await updateSupplierProduct(session, productParam(params.productId), body, { ip, userAgent }),
  }),
  { auth: "user", permission: "supplier.products.write", body: productUpdateSchema, rateLimit: "write" },
);

export const DELETE = route(
  async ({ session, params, ip, userAgent }) => {
    await deleteSupplierProduct(session, productParam(params.productId), { ip, userAgent });
    return { status: 204 };
  },
  { auth: "user", permission: "supplier.products.manage", rateLimit: "write" },
);
