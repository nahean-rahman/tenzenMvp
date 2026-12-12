// AORD-09 POST unlock documents (BR-ORD-34, B-85 approved D-31): served only while FF_ORDER_DOCUMENT_LOCKS is on, 404 while
// off. Operations / Super Admin unlock ONE current locked document (`documentId`) with a reason; audit `order.documents_unlocked`, staff-only timeline row. Returns the
// AdminOrder (AORD-02 view).
import { documentUnlockRequestSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { adminOrderParam, getAdminOrder } from "@/server/services/admin-orders";
import { unlockOrderDocuments } from "@/server/services/order-documents";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_ORDER_DOCUMENT_LOCKS",
  route(
    async ({ session, params, body, ip, userAgent }) => {
      const id = adminOrderParam(params.orderId);
      await unlockOrderDocuments(session, id, body, { ip, userAgent });
      return { body: await getAdminOrder(session, id) };
    },
    { auth: "staff", permission: "admin.orders.intervene", body: documentUnlockRequestSchema, rateLimit: "write" },
  ),
);
