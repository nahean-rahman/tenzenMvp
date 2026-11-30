// TEAM-09: create an account from an invitation and accept it (no session; the page signs in next).
import { invitationRegisterSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { registerFromInvitation } from "@/server/services/team";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ body, ip, userAgent }) => ({ status: 201, body: await registerFromInvitation(body, { ip, userAgent }) }),
  { auth: "public", body: invitationRegisterSchema, rateLimit: "auth" },
);
