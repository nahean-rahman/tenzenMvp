// AUSR-13: resend a pending or expired staff invitation (new token, new 7-day expiry).
import { route } from "@/server/http/route";
import { uuidParam } from "@/server/http/params";
import { resendStaffInvitation } from "@/server/services/admin-users";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({
    body: await resendStaffInvitation(session, uuidParam(params.invitationId, "Invitation"), { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.staff.manage", rateLimit: "write" },
);
