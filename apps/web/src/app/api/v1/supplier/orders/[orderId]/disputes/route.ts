// DSP-02 open a dispute on a supplier order (WF-105 intake, WF-050 "Report issue"; owner and manager only, BR-DSP-03/04).
import { disputeCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { orderParam } from "@/server/services/buyer-orders";
import { openDispute } from "@/server/services/disputes";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await openDispute(session, "supplier", orderParam(params.orderId), body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "supplier.disputes.open",
    body: disputeCreateSchema,
    rateLimit: "write",
    operationId: "openSupplierDispute",
    idempotency: "optional",
  },
);
