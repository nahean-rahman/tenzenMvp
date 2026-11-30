// MOD-09 uphold or overturn an appeal (D-10 FF_MODERATION_APPEALS): overturn → product approved.
import { appealDecisionSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { decideAppeal } from "@/server/services/product-moderation";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_MODERATION_APPEALS",
  route(
    async ({ session, params, body, ip, userAgent }) => ({
      body: await decideAppeal(session, uuidParam(params.appealId, "Appeal"), body, { ip, userAgent }),
    }),
    { auth: "staff", permission: "admin.moderation.decide", body: appealDecisionSchema, rateLimit: "write" },
  ),
);
