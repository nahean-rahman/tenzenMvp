// AUSR-01: users directory (tabs buyers, suppliers, staff) with filters (WF-059). Every staff role (admin.users.view).
import { adminUsersQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listUsers } from "@/server/services/admin-users";

export const dynamic = "force-dynamic";

export const GET = route(async ({ query }) => ({ body: await listUsers(query) }), {
  auth: "staff",
  permission: "admin.users.view",
  query: adminUsersQuerySchema,
  rateLimit: "read",
});
