// MOD-07 mark / unmark featured (BR-PRD-11; approved products only).
import { featuredRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { productParam } from "@/server/services/product-params";
import { setProductFeatured } from "@/server/services/product-moderation";

export const dynamic = "force-dynamic";

export const PUT = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await setProductFeatured(session, productParam(params.productId), body, { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.moderation.decide", body: featuredRequestSchema, rateLimit: "write" },
);
