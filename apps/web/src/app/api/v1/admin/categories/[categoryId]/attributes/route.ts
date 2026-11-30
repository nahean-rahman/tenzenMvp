// ACAT-07: replace attribute definitions (ADR-005 category version; stored product values are kept).
import { categoryAttributesSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { uuidParam } from "@/server/http/params";
import { setCategoryAttributes } from "@/server/services/admin-categories";

export const dynamic = "force-dynamic";

export const PUT = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await setCategoryAttributes(session, uuidParam(params.categoryId, "Category"), body, { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.categories.manage", body: categoryAttributesSchema, rateLimit: "write" },
);
