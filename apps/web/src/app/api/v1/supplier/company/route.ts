// SUP-01 my supplier company, SUP-02 update the profile (WF-036; legal fields Owner only, BR-VER-08; ADR-005).
import { supplierCompanyUpdateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { getSupplierCompany, updateSupplierCompany } from "@/server/services/supplier-company";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session }) => ({ body: await getSupplierCompany(session) }), {
  auth: "user",
  permission: "supplier.company.view",
  rateLimit: "read",
});

export const PATCH = route(
  async ({ session, body, ip, userAgent }) => ({ body: await updateSupplierCompany(session, body, { ip, userAgent }) }),
  { auth: "user", permission: "supplier.company.edit", body: supplierCompanyUpdateSchema, rateLimit: "write" },
);
