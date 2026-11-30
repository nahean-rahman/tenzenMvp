// ACAT-03 (edit, ADR-005 version) and ACAT-08 (delete an unused category; FF_CATEGORY_DELETE, BR-CAT-05, off → 404).
import { categoryDeleteQuerySchema, categoryUpdateSchema } from "@tenzen/shared";
import { isEnabled } from "@/server/flags";
import { notFound, validationFailed, zodIssues } from "@/server/http/errors";
import { route } from "@/server/http/route";
import { uuidParam } from "@/server/http/params";
import { deleteCategory, updateCategory } from "@/server/services/admin-categories";

export const dynamic = "force-dynamic";

export const PATCH = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await updateCategory(session, uuidParam(params.categoryId, "Category"), body, { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.categories.manage", body: categoryUpdateSchema, rateLimit: "write" },
);

export const DELETE = route(
  async ({ session, params, req, ip, userAgent }) => {
    // Proposed rule BR-CAT-05: the operation does not exist while FF_CATEGORY_DELETE is off (checked before the query).
    if (!(await isEnabled("FF_CATEGORY_DELETE"))) throw notFound("Resource");
    const parsed = categoryDeleteQuerySchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
    if (!parsed.success) throw validationFailed(zodIssues(parsed.error));
    await deleteCategory(session, uuidParam(params.categoryId, "Category"), parsed.data.version, { ip, userAgent });
    return { status: 204 };
  },
  { auth: "staff", permission: "admin.categories.manage", rateLimit: "write" },
);
