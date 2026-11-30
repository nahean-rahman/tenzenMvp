// ACAT-06: archive (reason required); blocked while live products or an active sub-category remain (409 in_use).
import { reasonRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { uuidParam } from "@/server/http/params";
import { archiveCategory } from "@/server/services/admin-categories";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await archiveCategory(session, uuidParam(params.categoryId, "Category"), body.reason, { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.categories.manage", body: reasonRequestSchema, rateLimit: "write" },
);
