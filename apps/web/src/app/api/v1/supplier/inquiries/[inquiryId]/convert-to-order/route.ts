// SINQ-08 POST Convert to order (D7; owner, manager, sales: `supplier.inquiries.write`): a Draft order for the buyer,
// prefilled by the dialog from the latest quotation; inquiry → Converted to Order through order-state; 409 on a second
// conversion; 403 `supplier_suspended`; Idempotency-Key required (it creates an order).
import { inquiryConvertToOrderSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { convertInquiryToOrder } from "@/server/services/inquiry-conversion";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await convertInquiryToOrder(session, params.inquiryId, body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "supplier.inquiries.write",
    body: inquiryConvertToOrderSchema,
    rateLimit: "write",
    operationId: "convertInquiryToOrder",
    idempotency: "required",
  },
);
