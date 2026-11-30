// TEAM-02: invite a team member by email with one role (BR-ACC-11; 7-day single-use link, BR-ACC-06 default).
import { supplierInvitationCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { inviteSupplierMember } from "@/server/services/team";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({
    status: 201,
    body: await inviteSupplierMember(session, body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "supplier.team.manage",
    body: supplierInvitationCreateSchema,
    rateLimit: "write",
    operationId: "inviteSupplierTeamMember",
    idempotency: "optional",
  },
);
