// PRD-14 create drafts from the valid rows (D-10 FF_PRODUCT_CSV_IMPORT).
import { flagGate } from "@/server/http/flag-gate";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { commitProductImport } from "@/server/services/product-imports";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_PRODUCT_CSV_IMPORT",
  route(
    async ({ session, params, ip, userAgent }) => ({
      body: await commitProductImport(session, uuidParam(params.importId, "Import"), { ip, userAgent }),
    }),
    {
      auth: "user",
      permission: "supplier.products.manage",
      rateLimit: "write",
      operationId: "commitProductImport",
      idempotency: "optional",
    },
  ),
);
