// PRD-11 bulk archive / submit (Owner, Manager); per-item results, each with its own audit row.
import { productBulkSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { bulkSupplierProducts } from "@/server/services/products";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({ body: await bulkSupplierProducts(session, body, { ip, userAgent }) }),
  { auth: "user", permission: "supplier.products.manage", body: productBulkSchema, rateLimit: "write" },
);
