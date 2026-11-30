// AUSR-06: replace a staff user's roles (Super Admin). Not self; the last active Super Admin keeps the role.
import { staffRolesRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { uuidParam } from "@/server/http/params";
import { setStaffRoles } from "@/server/services/admin-users";

export const dynamic = "force-dynamic";

export const PUT = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await setStaffRoles(session, uuidParam(params.userId, "User"), body.roles, body.reason, { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.staff.manage", body: staffRolesRequestSchema, rateLimit: "write" },
);
