// AUSR-09 (invite a staff user with roles, M-8) and AUSR-11 (list staff invitations). Super Admin (admin.staff.manage).
import { listStaffInvitationsQuerySchema, staffInvitationCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { inviteStaff, listStaffInvitations } from "@/server/services/admin-users";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({ status: 201, body: await inviteStaff(session, body, { ip, userAgent }) }),
  {
    auth: "staff",
    permission: "admin.staff.manage",
    body: staffInvitationCreateSchema,
    rateLimit: "write",
    operationId: "adminInviteStaff",
    idempotency: "optional",
  },
);

export const GET = route(async ({ query }) => ({ body: await listStaffInvitations(query) }), {
  auth: "staff",
  permission: "admin.staff.manage",
  query: listStaffInvitationsQuerySchema,
  rateLimit: "read",
});
