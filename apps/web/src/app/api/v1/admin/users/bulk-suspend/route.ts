// AUSR-08: suspend several users; each item follows AUSR-03 (self, staff and last-Super-Admin guards) with its own result.
import { bulkSuspendSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { bulkSuspend } from "@/server/services/admin-users";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({ body: await bulkSuspend(session, body.userIds, body.reason, { ip, userAgent }) }),
  { auth: "staff", permission: "admin.users.suspend", body: bulkSuspendSchema, rateLimit: "write" },
);
