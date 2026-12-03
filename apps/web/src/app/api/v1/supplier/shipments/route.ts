// SSHP-01 GET: WF-051 shipping dashboard (To prepare · Ready · Shipped · In transit · Delayed · Delivered).
import { supplierShipmentsQuerySchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { listSupplierShipments } from "@/server/services/shipments";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, query }) => ({ body: await listSupplierShipments(session, query) }), {
  auth: "user",
  permission: "supplier.shipments.view",
  query: supplierShipmentsQuerySchema,
  rateLimit: "read",
});
