// SORD-10 POST remind buyer to confirm delivery (BR-ORD-17; owner, manager, sales: `supplier.orders.update`):
// Delivered ≥ 3 days and unconfirmed; 429 `reminder_too_soon` within 24 h only with FF_REMINDER_LIMITS (BR-NOT-22).
import { route } from "@/server/http/route";
import { remindBuyerToConfirm } from "@/server/services/supplier-orders";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, ip, userAgent }) => ({ body: await remindBuyerToConfirm(session, params.orderId, { ip, userAgent }) }),
  { auth: "user", permission: "supplier.orders.update", rateLimit: "write" },
);
