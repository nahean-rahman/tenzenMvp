// MOD-03 approve (product live, or the pending revision applied); notifies the supplier (BR-NOT-11).
import { moderationApproveSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { productParam } from "@/server/services/product-params";
import { approveProduct } from "@/server/services/product-moderation";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await approveProduct(session, productParam(params.productId), body, { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.moderation.decide", body: moderationApproveSchema, optionalBody: true, rateLimit: "write" },
);
