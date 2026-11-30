// ASUP-06 internal notes (staff view), ASUP-07 add an internal note (admin.suppliers.decide: Super Admin, Verification).
import { noteCreateSchema, pageQuerySchema } from "@tenzen/shared";
import { supplierParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { addSupplierNote, listSupplierNotes } from "@/server/services/admin-suppliers";

export const dynamic = "force-dynamic";

export const GET = route(async ({ params, query }) => ({ body: await listSupplierNotes(supplierParam(params.supplierId), query) }), {
  auth: "staff",
  permission: "admin.suppliers.view",
  query: pageQuerySchema,
  rateLimit: "read",
});

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await addSupplierNote(session, supplierParam(params.supplierId), body, { ip, userAgent }),
  }),
  {
    auth: "staff",
    permission: "admin.suppliers.decide",
    body: noteCreateSchema,
    rateLimit: "write",
    operationId: "adminAddSupplierNote",
    idempotency: "optional",
  },
);
