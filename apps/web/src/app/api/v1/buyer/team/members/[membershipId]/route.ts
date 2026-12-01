// BTEAM-03 change a buyer member's role, BTEAM-04 remove a member (last Owner guarded, BR-ACC-04 default B-29).
import { buyerMemberUpdateSchema } from "@tenzen/shared";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { removeBuyerMember, updateBuyerMember } from "@/server/services/team";

export const dynamic = "force-dynamic";

export const PATCH = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await updateBuyerMember(session, uuidParam(params.membershipId, "Team member"), body.role, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "buyer.team.manage",
    body: buyerMemberUpdateSchema,
    rateLimit: "write",
    operationId: "updateBuyerTeamMember",
    idempotency: "optional",
  },
);

export const DELETE = route(
  async ({ session, params, ip, userAgent }) => {
    await removeBuyerMember(session, uuidParam(params.membershipId, "Team member"), { ip, userAgent });
    return { status: 204 };
  },
  {
    auth: "user",
    permission: "buyer.team.manage",
    rateLimit: "write",
    operationId: "removeBuyerTeamMember",
    idempotency: "optional",
  },
);
