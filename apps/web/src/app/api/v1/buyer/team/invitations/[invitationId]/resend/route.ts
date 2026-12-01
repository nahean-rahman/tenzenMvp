// BTEAM-06: resend a pending or expired buyer invitation (new token, new 7-day expiry; not idempotent; mirrors TEAM-07).
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { resendBuyerInvitation } from "@/server/services/team";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({
    body: await resendBuyerInvitation(session, uuidParam(params.invitationId, "Invitation"), { ip, userAgent }),
  }),
  { auth: "user", permission: "buyer.team.manage", rateLimit: "write" },
);
