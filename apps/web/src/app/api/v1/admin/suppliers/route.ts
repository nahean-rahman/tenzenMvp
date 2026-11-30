// ASUP-01 supplier directory with filters and risk flags (WF-061). admin.suppliers.view includes Moderator (B-27).
import { adminSuppliersQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listSuppliers } from "@/server/services/admin-suppliers";

export const dynamic = "force-dynamic";

export const GET = route(async ({ query }) => ({ body: await listSuppliers(query) }), {
  auth: "staff",
  permission: "admin.suppliers.view",
  query: adminSuppliersQuerySchema,
  rateLimit: "read",
});
