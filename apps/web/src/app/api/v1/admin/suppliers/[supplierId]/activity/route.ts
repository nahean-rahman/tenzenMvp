// ASUP-08 supplier activity timeline (audit rows of the company, its cases, documents, notes, team and bank).
import { pageQuerySchema } from "@tenzen/shared";
import { supplierParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { supplierActivity } from "@/server/services/admin-suppliers";

export const dynamic = "force-dynamic";

export const GET = route(async ({ params, query }) => ({ body: await supplierActivity(supplierParam(params.supplierId), query) }), {
  auth: "staff",
  permission: "admin.suppliers.view",
  query: pageQuerySchema,
  rateLimit: "read",
});
