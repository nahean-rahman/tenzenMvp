// SORD-14 POST replace an unlocked order / shipment document (BR-ORD-34, B-85 approved D-31): served only while
// FF_ORDER_DOCUMENT_LOCKS is on, 404 while off. The replaced row is soft-deleted (not kept in the history); the new
// row takes its place and is locked. A locked document is 409 `document_locked`, an earlier version 409 `not_current`.
// Key as SORD-13. Audit `*.document_replaced`; party-visible `document_uploaded` timeline row.
import { orderDocumentReplaceSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { uuidParam } from "@/server/http/params";
import { route } from "@/server/http/route";
import { orderParam } from "@/server/services/buyer-orders";
import { replaceSupplierOrderDocument } from "@/server/services/order-documents";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_ORDER_DOCUMENT_LOCKS",
  route(
    async ({ session, params, body, ip, userAgent }) => {
      const orderId = orderParam(params.orderId);
      return {
        status: 201,
        body: await replaceSupplierOrderDocument(session, orderId, uuidParam(params.documentId, "Document"), body, { ip, userAgent }),
      };
    },
    {
      auth: "user",
      permission: "supplier.orders.view",
      body: orderDocumentReplaceSchema,
      rateLimit: "write",
      operationId: "replaceOrderDocument",
      idempotency: "optional",
    },
  ),
);
