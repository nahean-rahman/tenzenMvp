// ACAT-01 (full tree incl. hidden and archived) and ACAT-02 (create). Super Admin, Moderator (admin.categories.manage).
import { adminCategoriesQuerySchema, categoryCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { adminCategoryTree, createCategory } from "@/server/services/admin-categories";

export const dynamic = "force-dynamic";

export const GET = route(async ({ query }) => ({ body: await adminCategoryTree(query.status) }), {
  auth: "staff",
  permission: "admin.categories.manage",
  query: adminCategoriesQuerySchema,
  rateLimit: "read",
});

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({ status: 201, body: await createCategory(session, body, { ip, userAgent }) }),
  {
    auth: "staff",
    permission: "admin.categories.manage",
    body: categoryCreateSchema,
    rateLimit: "write",
    operationId: "adminCreateCategory",
    idempotency: "optional",
  },
);
