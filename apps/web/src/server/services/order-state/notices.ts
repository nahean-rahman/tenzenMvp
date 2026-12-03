// T4-11 (scope §8, ADR-010 item 8): order and shipment notices, added to the transaction's NoticeBatch and written
// when it flushes (trade-notify.ts). Audiences: buyer members holding `buyer.orders.view` (shipment notices
// `buyer.shipments.view`), supplier members holding `supplier.orders.view` (shipment notices `supplier.shipments.view`),
// staff by role. Every notice carries the order's public ID in `data` and deep-links to the recipient's order or
// shipment page (BR-GEN-15). Proposed notices are dropped at flush time while their flag is off.
import type { NotificationType } from "../../notify/registry";
import type { TradeContext } from "../trade-state";
import type { LockedOrder } from "./locks";

/** Display names for notice bodies: the buyer company (CTO D5: order surfaces name it) and the supplier. */
export async function orderParties(
  t: TradeContext,
  buyerCompanyId: string,
  supplierId: string,
): Promise<{ buyerName: string | null; supplierName: string | null }> {
  // Sequential: one connection carries the interactive transaction.
  const b = await t.tx.buyerCompany.findUnique({ where: { id: buyerCompanyId }, select: { name: true } });
  const s = await t.tx.supplierCompany.findUnique({ where: { id: supplierId }, select: { legalName: true, brandName: true } });
  return { buyerName: b?.name ?? null, supplierName: s ? (s.brandName ?? s.legalName) : null };
}

type OrderNoticeType = Extract<
  NotificationType,
  | "order.submitted_buyer"
  | "order.submitted_supplier"
  | "order.accepted_buyer"
  | "order.accepted_supplier"
  | "order.rejected_buyer"
  | "order.rejected_supplier"
  | "order.delivery_confirmed_supplier"
  | "order.auto_cancelled_buyer"
  | "order.auto_cancelled_supplier"
  | "order.auto_confirmed_buyer"
  | "order.auto_confirmed_supplier"
  | "order.reminder_buyer"
  | "order.acceptance_warning"
  | "order.status_changed_buyer"
  | "order.status_changed_supplier"
>;

/** One order notice to one party's members (`<party>.orders.view`). */
export function notifyOrder(
  t: TradeContext,
  order: Pick<LockedOrder, "publicId" | "buyerCompanyId" | "supplierId">,
  type: OrderNoticeType,
  party: "buyer" | "supplier",
  params: { companyName?: string | null; reason?: string | null; status?: LockedOrder["status"]; byOperations?: boolean },
): void {
  const audience =
    party === "buyer"
      ? ({ kind: "buyer", companyId: order.buyerCompanyId, permission: "buyer.orders.view" } as const)
      : ({ kind: "supplier", companyId: order.supplierId, permission: "supplier.orders.view" } as const);
  t.notices.add(type, audience, { orderPublicId: order.publicId, ...params } as never, { data: { orderId: order.publicId } });
}

type ShipmentNoticeType = Extract<NotificationType, "shipment.status" | "shipment.tracking_added">;

/** BR-NOT-07: a shipment notice to the buyer members holding `buyer.shipments.view`. */
export function notifyShipment(
  t: TradeContext,
  order: Pick<LockedOrder, "publicId" | "buyerCompanyId">,
  shipment: { publicId: string; status: LockedOrder["status"] | string },
  type: ShipmentNoticeType,
): void {
  t.notices.add(
    type,
    { kind: "buyer", companyId: order.buyerCompanyId, permission: "buyer.shipments.view" },
    { shipmentPublicId: shipment.publicId, orderPublicId: order.publicId, status: shipment.status as never },
    { data: { orderId: order.publicId, shipmentId: shipment.publicId } },
  );
}
