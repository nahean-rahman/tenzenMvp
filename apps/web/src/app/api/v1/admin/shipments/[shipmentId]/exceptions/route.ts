// ASHP-06 shipment Exception / incident (proposed: BR-SHP-09 FF_SHIPMENT_INCIDENTS, BR-ORD-33 FF_ORDER_EXCEPTION_RULES);
// 404 while both flags are off.
import { shipmentExceptionCreateSchema } from "@tenzen/shared";
import { ApiError } from "@/server/http/errors";
import { jsonError, requestIdFrom, route, type NextRouteContext } from "@/server/http/route";
import {
  adminShipmentParam,
  openShipmentException,
  shipmentExceptionsServed,
} from "@/server/services/admin-shipments";

export const dynamic = "force-dynamic";

const handler = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await openShipmentException(session, adminShipmentParam(params.shipmentId), body, {
      ip,
      userAgent,
    }),
  }),
  {
    auth: "staff",
    permission: "admin.shipments.manage",
    body: shipmentExceptionCreateSchema,
    rateLimit: "write",
    operationId: "adminOpenShipmentException",
    idempotency: "optional",
  },
);

export async function POST(req: Request, ctx?: NextRouteContext): Promise<Response> {
  if (!(await shipmentExceptionsServed()))
    return jsonError(new ApiError("NOT_FOUND", "Resource not found."), requestIdFrom(req));
  return handler(req, ctx);
}
