// SORD-07 POST progress note (owner, manager, sales: `supplier.orders.update`): one party-visible `progress_note`
// timeline row on a Processing order; audit `order.progress_note_added`.
import { progressNoteCreateSchema } from "@tenzen/shared";
import { route } from "@/server/http/route";
import { addSupplierOrderProgressNote } from "@/server/services/supplier-orders";

export const dynamic = "force-dynamic";

export const POST = route(
  async ({ session, params, body, ip, userAgent }) => ({
    status: 201,
    body: await addSupplierOrderProgressNote(session, params.orderId, body, { ip, userAgent }),
  }),
  {
    auth: "user",
    permission: "supplier.orders.update",
    body: progressNoteCreateSchema,
    rateLimit: "write",
    operationId: "addOrderProgressNote",
    idempotency: "optional",
  },
);
