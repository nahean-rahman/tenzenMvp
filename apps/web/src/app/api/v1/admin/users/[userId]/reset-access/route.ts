// AUSR-05: reset link / revoke sessions / reset 2FA. admin.users.reset_access (Super Admin, Operations); Support holds
// only admin.users.send_reset_link and may only send the link (403 otherwise). Checked in the service.
import { resetAccessSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { uuidParam } from "@/server/http/params";
import { resetAccess } from "@/server/services/admin-users";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await resetAccess(session, uuidParam(params.userId, "User"), body, { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.users.view", body: resetAccessSchema, rateLimit: "write" },
);
