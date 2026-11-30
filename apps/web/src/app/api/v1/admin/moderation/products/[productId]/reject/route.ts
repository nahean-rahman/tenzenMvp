// MOD-04 reject with a reason code (BR-PRD-09); notifies the supplier.
import { moderationRejectSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { productParam } from "@/server/services/product-params";
import { rejectProduct } from "@/server/services/product-moderation";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await rejectProduct(session, productParam(params.productId), body, { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.moderation.decide", body: moderationRejectSchema, rateLimit: "write" },
);
