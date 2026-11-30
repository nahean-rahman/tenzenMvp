// MOD-08 moderation appeals (WF-043/063; D-10 FF_MODERATION_APPEALS).
import { z } from "zod";
import { cursorSchema, limitSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { listAppeals } from "@/server/services/product-moderation";

export const dynamic = "force-dynamic";

const query = z.object({ status: z.enum(["open", "upheld", "overturned"]).optional(), cursor: cursorSchema.optional(), limit: limitSchema });

export const GET = flagGate(
  "FF_MODERATION_APPEALS",
  route(async ({ query: q }) => ({ body: await listAppeals(q) }), {
    auth: "staff",
    permission: "admin.moderation.view",
    query,
    rateLimit: "read",
  }),
);
