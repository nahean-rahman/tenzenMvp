// TEAM-06: accept a team or staff invitation with the signed-in account (email must match, single use).
import { invitationTokenBodySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { acceptInvitation } from "@/server/services/team";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({ body: await acceptInvitation(session, body.token, { ip, userAgent }) }),
  { auth: "user", permission: "account.profile.manage", body: invitationTokenBodySchema, rateLimit: "write" },
);
