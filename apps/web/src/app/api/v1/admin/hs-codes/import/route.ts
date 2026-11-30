// HS-07 import an HS code list (WF-066 "Import HS List"; D-10 FF_HS_CODE_MAPPING). Rows are validated one by one
// with the HS-02 field rules, so the boundary schema keeps each row unparsed.
import { z } from "zod";
import { hsCodeImportSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { importHsCodes } from "@/server/services/hs-codes";

export const dynamic = "force-dynamic";

const body = hsCodeImportSchema.extend({ rows: z.array(z.unknown()).min(1).max(2000) });

export const POST = flagGate(
  "FF_HS_CODE_MAPPING",
  route(
    async ({ session, body: b, ip, userAgent }) => ({ body: await importHsCodes(session, b, { ip, userAgent }) }),
    {
      auth: "staff",
      permission: "admin.categories.manage",
      body,
      rateLimit: "write",
      operationId: "adminImportHsCodes",
      idempotency: "optional",
    },
  ),
);
