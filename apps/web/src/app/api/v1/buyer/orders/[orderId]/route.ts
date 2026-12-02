// ORD-06 GET order detail, ORD-02 PATCH edit Draft (versioned, ADR-005), ORD-04 DELETE Draft (soft delete).
import { orderDraftUpdateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { deleteDraft, getBuyerOrder, orderParam, updateDraft } from "@/server/services/buyer-orders";

export const dynamic = "force-dynamic";

export const GET = route(async ({ session, params }) => ({ body: await getBuyerOrder(session, orderParam(params.orderId)) }), {
  auth: "user",
  permission: "buyer.orders.view",
  rateLimit: "read",
});

export const PATCH = route(
  async ({ session, params, body, ip, userAgent }) => ({
    body: await updateDraft(session, orderParam(params.orderId), body, { ip, userAgent }),
  }),
  { auth: "user", permission: "buyer.orders.place", body: orderDraftUpdateSchema, rateLimit: "write" },
);

export const DELETE = route(
  async ({ session, params, ip, userAgent }) => {
    await deleteDraft(session, orderParam(params.orderId), { ip, userAgent });
    return { status: 204 };
  },
  { auth: "user", permission: "buyer.orders.place", rateLimit: "write" },
);
