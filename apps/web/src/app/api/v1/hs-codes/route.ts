// HS-06 HS code suggestions for the product form (D-10 FF_HS_CODE_MAPPING).
import { z } from "zod";
import { limitSchema, uuidSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { searchHsCodes } from "@/server/services/hs-codes";

export const dynamic = "force-dynamic";

const query = z.object({ q: z.string().min(1).max(200).optional(), categoryId: uuidSchema.optional(), limit: limitSchema });

export const GET = flagGate(
  "FF_HS_CODE_MAPPING",
  route(async ({ query: q }) => ({ body: await searchHsCodes(q) }), {
    auth: "user",
    permission: "supplier.products.view",
    query,
    rateLimit: "read",
  }),
);
