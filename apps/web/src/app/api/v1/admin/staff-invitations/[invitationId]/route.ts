// AUSR-12: revoke a pending staff invitation (team invitations of companies are 404 here).
import { route } from "@/server/http/route";
import { uuidParam } from "@/server/http/params";
import { revokeStaffInvitation } from "@/server/services/admin-users";

export const dynamic = "force-dynamic";

export const DELETE = route(
  async ({ session, params, ip, userAgent }) => {
    await revokeStaffInvitation(session, uuidParam(params.invitationId, "Invitation"), { ip, userAgent });
    return { status: 204 };
  },
  { auth: "staff", permission: "admin.staff.manage", rateLimit: "write" },
);
