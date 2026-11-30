// MOD-06 reassign the category (BR-PRD-11; ADR-005 version).
import { reassignCategorySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { productParam } from "@/server/services/product-params";
import { reassignProductCategory } from "@/server/services/product-moderation";

export const dynamic = "force-dynamic";

export const PUT = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await reassignProductCategory(session, productParam(params.productId), body, { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.moderation.decide", body: reassignCategorySchema, rateLimit: "write" },
);
