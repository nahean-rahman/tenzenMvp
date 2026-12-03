// ROLE-03 update / ROLE-04 delete a custom role (system roles have no id here → 404). `admin.settings.roles`.
import { customRoleUpdateSchema } from "@tenzen/shared";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { deleteCustomRole, updateCustomRole } from "@/server/services/custom-roles";

export const dynamic = "force-dynamic";

export const PATCH = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await updateCustomRole(session, uuidParam(params.roleId, "Role"), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.settings.roles",
    body: customRoleUpdateSchema,
    rateLimit: "write",
    operationId: "adminUpdateCustomRole",
    idempotency: "optional",
  },
);

export const DELETE = route(
  async ({ session, params, ip, userAgent }) => {
    await deleteCustomRole(session, uuidParam(params.roleId, "Role"), { ip, userAgent });
    return { status: 204 };
  },
  { auth: "staff", permission: "admin.settings.roles", rateLimit: "write", operationId: "adminDeleteCustomRole", idempotency: "optional" },
);
