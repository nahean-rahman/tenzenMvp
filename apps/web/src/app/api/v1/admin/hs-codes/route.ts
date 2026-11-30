// HS-01 list, HS-02 create HS codes (WF-066; D-10 FF_HS_CODE_MAPPING).
import { z } from "zod";
import { cursorSchema, hsCodeCreateSchema, limitSchema, uuidSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { adminListHsCodes, createHsCode } from "@/server/services/hs-codes";

export const dynamic = "force-dynamic";

const query = z.object({
  q: z.string().min(1).max(200).optional(),
  categoryId: uuidSchema.optional(),
  cursor: cursorSchema.optional(),
  limit: limitSchema,
});

export const GET = flagGate(
  "FF_HS_CODE_MAPPING",
  route(async ({ query: q }) => ({ body: await adminListHsCodes(q) }), {
    auth: "staff",
    permission: "admin.categories.manage",
    query,
    rateLimit: "read",
  }),
);

export const POST = flagGate(
  "FF_HS_CODE_MAPPING",
  route(
    async ({ session, body, ip, userAgent }) => ({ status: 201, body: await createHsCode(session, body, { ip, userAgent }) }),
    {
      auth: "staff",
      permission: "admin.categories.manage",
      body: hsCodeCreateSchema,
      rateLimit: "write",
      operationId: "adminCreateHsCode",
      idempotency: "optional",
    },
  ),
);
