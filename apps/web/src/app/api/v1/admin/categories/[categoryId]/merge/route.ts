// ACAT-05: merge into another category (moves every product, archives the source; BR-CAT-02, BR-CAT-07).
import { categoryMergeSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { uuidParam } from "@/server/http/params";
import { mergeCategory } from "@/server/services/admin-categories";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await mergeCategory(session, uuidParam(params.categoryId, "Category"), body, { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.categories.manage", body: categoryMergeSchema, rateLimit: "write" },
);
