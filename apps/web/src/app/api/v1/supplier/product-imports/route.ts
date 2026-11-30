// PRD-12 validate a CSV product import (WF-042; D-10 FF_PRODUCT_CSV_IMPORT, BR-PRD-18). 404 while the flag is off.
import { productImportCreateSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { createProductImport } from "@/server/services/product-imports";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_PRODUCT_CSV_IMPORT",
  route(
    async ({ session, body, ip, userAgent }) => ({ status: 202, body: await createProductImport(session, body, { ip, userAgent }) }),
    {
      auth: "user",
      permission: "supplier.products.manage",
      body: productImportCreateSchema,
      rateLimit: "write",
      operationId: "createProductImport",
      idempotency: "optional",
    },
  ),
);
