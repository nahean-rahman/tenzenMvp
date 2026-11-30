// AUSR-10: deactivate a staff account (BR-ADM-13). Super Admin only; not self; not the last active Super Admin.
import { reasonRequestSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { uuidParam } from "@/server/http/params";
import { deactivateStaff } from "@/server/services/admin-users";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await deactivateStaff(session, uuidParam(params.userId, "User"), body.reason, { ip, userAgent }),
  }),
  { auth: "staff", permission: "admin.staff.manage", body: reasonRequestSchema, rateLimit: "write" },
);
