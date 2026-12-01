// BTEAM-05: revoke a pending buyer invitation (another company's invitation is 404).
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { revokeBuyerInvitation } from "@/server/services/team";

export const dynamic = "force-dynamic";

export const DELETE = route(
  async ({ session, params, ip, userAgent }) => {
    await revokeBuyerInvitation(session, uuidParam(params.invitationId, "Invitation"), { ip, userAgent });
    return { status: 204 };
  },
  {
    auth: "user",
    permission: "buyer.team.manage",
    rateLimit: "write",
    operationId: "revokeBuyerInvitation",
    idempotency: "optional",
  },
);
