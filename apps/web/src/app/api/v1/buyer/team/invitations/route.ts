// BTEAM-02: invite a buyer team member (manager or viewer; 7-day single-use link, BR-ACC-06 default B-29).
import { buyerInvitationCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { inviteBuyerMember } from "@/server/services/team";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({
    status: 201,
    body: await inviteBuyerMember(session, body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "buyer.team.manage",
    body: buyerInvitationCreateSchema,
    rateLimit: "write",
    operationId: "inviteBuyerTeamMember",
    idempotency: "optional",
  },
);
