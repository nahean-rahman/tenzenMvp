// SORD-13 DELETE an unlocked order / shipment document (BR-ORD-34, B-85 approved D-31): served only while
// FF_ORDER_DOCUMENT_LOCKS is on, 404 while off. Soft delete; the previous version becomes current again and stays
// locked; a locked document is 409 `document_locked`, an earlier version 409 `not_current`. Key: the one an upload of
// the document needs (SORD-08 kind → key rule; `supplier.shipments.write` on a shipment). Audit `*.document_deleted`.
import { flagGate } from "@/server/http/flag-gate";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { orderParam } from "@/server/services/buyer-orders";
import { deleteSupplierOrderDocument } from "@/server/services/order-documents";

export const dynamic = "force-dynamic";

export const DELETE = flagGate(
  "FF_ORDER_DOCUMENT_LOCKS",
  route(
    async ({ session, params, ip, userAgent }) => {
      const orderId = orderParam(params.orderId);
      await deleteSupplierOrderDocument(session, orderId, uuidParam(params.documentId, "Document"), { ip, userAgent });
      return { status: 204 };
    },
    { auth: "user", permission: "supplier.orders.view", rateLimit: "write" },
  ),
);
