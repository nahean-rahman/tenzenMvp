// PRD-13 import status and row errors (D-10 FF_PRODUCT_CSV_IMPORT).
import { flagGate } from "@/server/http/flag-gate";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { getProductImport } from "@/server/services/product-imports";

export const dynamic = "force-dynamic";

export const GET = flagGate(
  "FF_PRODUCT_CSV_IMPORT",
  route(async ({ session, params }) => ({ body: await getProductImport(session, uuidParam(params.importId, "Import")) }), {
    auth: "user",
    permission: "supplier.products.manage",
    rateLimit: "read",
  }),
);
