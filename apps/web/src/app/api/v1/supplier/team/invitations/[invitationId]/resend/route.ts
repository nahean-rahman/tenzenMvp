// TEAM-07: resend a pending or expired invitation (new token, new 7-day expiry; not idempotent).
import { route } from "@/server/http/route";
import { uuidParam } from "@/server/http/params";
import { resendSupplierInvitation } from "@/server/services/team";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({
    body: await resendSupplierInvitation(session, uuidParam(params.invitationId, "Invitation"), { ip, userAgent }),
  }),
  { auth: "user", permission: "supplier.team.manage", rateLimit: "write" },
);
