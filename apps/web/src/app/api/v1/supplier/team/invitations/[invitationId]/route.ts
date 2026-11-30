// TEAM-05: revoke a pending invitation of my company (another company's invitation is 404).
import { route } from "@/server/http/route";
import { uuidParam } from "@/server/http/params";
import { revokeSupplierInvitation } from "@/server/services/team";

export const dynamic = "force-dynamic";

export const DELETE = route(
  async ({ session, params, ip, userAgent }) => {
    await revokeSupplierInvitation(session, uuidParam(params.invitationId, "Invitation"), { ip, userAgent });
    return { status: 204 };
  },
  { auth: "user", permission: "supplier.team.manage", rateLimit: "write" },
);
