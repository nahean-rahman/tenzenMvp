// TEAM-08: invitation preview for /auth/invite/[token] (token in the body, never in the URL; read-only).
import { invitationTokenBodySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { lookupInvitation } from "@/server/services/team";

export const dynamic = "force-dynamic";

export const POST = route(async ({ body }) => ({ body: await lookupInvitation(body.token) }), {
  auth: "public",
  body: invitationTokenBodySchema,
  rateLimit: "auth",
});
