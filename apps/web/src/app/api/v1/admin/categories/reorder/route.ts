// ACAT-04: reorder siblings / move categories under a parent.
import { categoryReorderSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { reorderCategories } from "@/server/services/admin-categories";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({ body: await reorderCategories(session, body, { ip, userAgent }) }),
  { auth: "staff", permission: "admin.categories.manage", body: categoryReorderSchema, rateLimit: "write" },
);
