// HS-05 map HS codes to a category (D-10 FF_HS_CODE_MAPPING); replaces the mapping, first id is primary.
import { categoryHsCodesSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { setCategoryHsCodes } from "@/server/services/hs-codes";

export const dynamic = "force-dynamic";

export const PUT = flagGate(
  "FF_HS_CODE_MAPPING",
  route(
    async ({ session, params, body, ip, userAgent }) => ({
      body: await setCategoryHsCodes(session, uuidParam(params.categoryId, "Category"), body, { ip, userAgent }),
    }),
    { auth: "staff", permission: "admin.categories.manage", body: categoryHsCodesSchema, rateLimit: "write" },
  ),
);
