// PRD-15 CSV template for a category (D-10 FF_PRODUCT_CSV_IMPORT): base columns + one attr:<key> per attribute.
import { z } from "zod";
import { uuidSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { productImportTemplate } from "@/server/services/product-imports";

export const dynamic = "force-dynamic";

const query = z.object({ categoryId: uuidSchema });

export const GET = flagGate(
  "FF_PRODUCT_CSV_IMPORT",
  route(
    async ({ query: q }) =>
      new Response(await productImportTemplate(q.categoryId), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="tenzen-product-import.csv"',
          "Cache-Control": "no-store",
        },
      }),
    { auth: "user", permission: "supplier.products.manage", query, rateLimit: "read" },
  ),
);
