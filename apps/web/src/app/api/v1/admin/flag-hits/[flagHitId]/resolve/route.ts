// FLAG-06 dismiss or mark a rule-flag hit as actioned. The key depends on the hit target (product hits:
// admin.moderation.decide; supplier hits: admin.verification.review), so it is checked after loading the hit.
import { flagHitResolveSchema } from "@tenzen/shared";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { resolveFlagHit } from "@/server/services/flag-rules";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await resolveFlagHit(session, uuidParam(params.flagHitId, "Flag hit"), body, { ip, userAgent }),
  }),
  { auth: "staff", permission: "console.admin.access", body: flagHitResolveSchema, rateLimit: "write" },
);
