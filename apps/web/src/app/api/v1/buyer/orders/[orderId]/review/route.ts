// ORD-14 POST review supplier (proposed BR-ORD-26, B-23): served only while FF_SUPPLIER_REVIEWS is on, 404 while off.
import { supplierReviewCreateSchema } from "@tenzen/shared";
import { flagGate } from "@/server/http/flag-gate";
import { route } from "@/server/http/route";
import { orderParam, reviewSupplier } from "@/server/services/buyer-orders";

export const dynamic = "force-dynamic";

export const POST = flagGate(
  "FF_SUPPLIER_REVIEWS",
  route(
    async ({ session, params, body, ip, userAgent }) => ({
      status: 201,
      body: await reviewSupplier(session, orderParam(params.orderId), body, { ip, userAgent }),
    }),
    {
      auth: "user",
      permission: "buyer.reviews.write",
      body: supplierReviewCreateSchema,
      rateLimit: "write",
      operationId: "reviewSupplier",
      idempotency: "optional",
    },
  ),
);
