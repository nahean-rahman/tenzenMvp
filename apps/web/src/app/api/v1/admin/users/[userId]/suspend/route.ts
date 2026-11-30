// AUSR-03: suspend (reason required; revokes sessions). Staff targets need admin.staff.manage; not self; not the last
// active Super Admin (BR-ADM-14).
import { reasonRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { uuidParam } from "@/server/http/params";
import { suspendUser } from "@/server/services/admin-users";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await suspendUser(session, uuidParam(params.userId, "User"), body.reason, { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.users.suspend", body: reasonRequestSchema, rateLimit: "write" },
);
