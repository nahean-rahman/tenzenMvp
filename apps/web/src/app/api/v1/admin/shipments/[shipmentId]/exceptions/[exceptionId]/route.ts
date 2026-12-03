// ASHP-07 update / resolve a shipment exception (proposed, gated like ASHP-06): 404 while FF_SHIPMENT_INCIDENTS and
// FF_ORDER_EXCEPTION_RULES are both off.
import { shipmentExceptionParamsSchema, shipmentExceptionUpdateSchema } from "@tenzen/shared";
import { ApiError, notFound } from "@/server/http/errors";
import { jsonError, requestIdFrom, route, type NextRouteContext } from "@/server/http/route";
import {
  adminShipmentParam,
  shipmentExceptionsServed,
  updateShipmentException,
} from "@/server/services/admin-shipments";

export const dynamic = "force-dynamic";

const handler = route(
  async ({ session, params, body, ip, userAgent }) => {
    const shipmentId = adminShipmentParam(params.shipmentId);
    const p = shipmentExceptionParamsSchema.safeParse(params);
    if (!p.success) throw notFound("Exception");
    return {
      body: await updateShipmentException(session, shipmentId, p.data.exceptionId, body, {
        ip,
        userAgent,
      }),
    };
  },
  {
    auth: "staff",
    permission: "admin.shipments.manage",
    body: shipmentExceptionUpdateSchema,
    rateLimit: "write",
  },
);

export async function PATCH(req: Request, ctx?: NextRouteContext): Promise<Response> {
  if (!(await shipmentExceptionsServed()))
    return jsonError(new ApiError("NOT_FOUND", "Resource not found."), requestIdFrom(req));
  return handler(req, ctx);
}
