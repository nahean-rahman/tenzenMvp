// ROLE-01 role matrix and ROLE-02 create a custom role (BR-ADM-04, CTO D12, ADR-011 item 11). `admin.settings.roles`.
import { customRoleCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { createCustomRole, roleMatrix } from "@/server/services/custom-roles";

export const dynamic = "force-dynamic";

export const GET = route(async () => ({ body: await roleMatrix() }), {
  auth: "staff",
  permission: "admin.settings.roles",
  rateLimit: "read",
});

export const POST = route(
  async ({ session, body, ip, userAgent }) => ({ status: 201, body: await createCustomRole(session, body, { ip, userAgent }) }),
  {
    auth: "staff",
    permission: "admin.settings.roles",
    body: customRoleCreateSchema,
    rateLimit: "write",
    operationId: "adminCreateCustomRole",
    idempotency: "optional",
  },
);
