// MOD-01 moderation queue, oldest first (WF-063; BR-PRD-16; priority behind FF_MODERATION_PRIORITY).
import { moderationQueueQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listModerationQueue } from "@/server/services/product-moderation";

export const dynamic = "force-dynamic";

export const GET = route(async ({ query }) => ({ body: await listModerationQueue(query) }), {
  auth: "staff",
  permission: "admin.moderation.view",
  query: moderationQueueQuerySchema,
  rateLimit: "read",
});
