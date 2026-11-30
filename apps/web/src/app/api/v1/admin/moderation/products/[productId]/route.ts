// MOD-02 product preview, diff, flags and history (WF-064).
import { route } from "@/server/http/route";
import { productParam } from "@/server/services/product-params";
import { getModerationItem } from "@/server/services/product-moderation";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, params }) => ({ body: await getModerationItem(session, productParam(params.productId)) }), {
  auth: "staff",
  permission: "admin.moderation.view",
  rateLimit: "read",
});
