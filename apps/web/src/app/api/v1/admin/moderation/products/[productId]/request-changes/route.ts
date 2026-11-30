// MOD-05 request changes with field-level comments (BR-PRD-09); notifies the supplier.
import { moderationChangesSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { productParam } from "@/server/services/product-params";
import { requestProductChanges } from "@/server/services/product-moderation";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await requestProductChanges(session, productParam(params.productId), body, { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.moderation.decide", body: moderationChangesSchema, rateLimit: "write" },
);
