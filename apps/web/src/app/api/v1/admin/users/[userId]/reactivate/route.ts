// AUSR-04: suspended → active; a deactivated staff account only by a Super Admin (admin.staff.manage).
import { reasonRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { uuidParam } from "@/server/http/params";
import { reactivateUser } from "@/server/services/admin-users";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await reactivateUser(session, uuidParam(params.userId, "User"), body.reason, { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.users.suspend", body: reasonRequestSchema, rateLimit: "write" },
);
