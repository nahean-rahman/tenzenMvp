// ADR-010 item 9 (order-access, shipment part): "may this caller see this shipment". A shipment is read through its
// order (OWN_BUYER / OWN_SUPPLIER child resolution, ROLES "Ownership rules"):
// - Embedded in an order response (ORD-06 `shipments`, SORD-02, AORD-02): the order rule alone (orderReadVia).
// - Standalone shipment endpoints (BSHP-01/03, SSHP-01/03, ASHP-01/02): the order rule AND the side's shipment view
//   key: `buyer.shipments.view` (buyer company), `supplier.shipments.view` (supplier), `admin.shipments.view` (staff).
// Cross-company or unknown → 404 (the caller answers it).
import type { Prisma } from "@tenzen/db";
import { can, type Principal } from "@tenzen/shared";
import {
  buyerCanReadOrder,
  buyerOrdersWhere,
  isBuyerCartDraft,
  orderReadVia,
  staffOrdersWhere,
  supplierCanReadOrder,
  supplierOrdersWhere,
  type OrderAccessRow,
  type OrderReadVia,
} from "./order";

type Caller = { principal: Principal };

/** Embedded shipment summaries follow the order rule. */
export function embeddedShipmentReadVia(ctx: Caller, order: OrderAccessRow): OrderReadVia | null {
  return orderReadVia(ctx, order);
}

/** Standalone shipment endpoints: the order rule plus the shipment view key of the reading side. */
export function shipmentReadVia(ctx: Caller, order: OrderAccessRow): OrderReadVia | null {
  const p = ctx.principal;
  if (buyerCanReadOrder(ctx, order) && can(p, "buyer.shipments.view", { buyerCompanyId: order.buyerCompanyId })) return "buyer";
  if (supplierCanReadOrder(ctx, order) && can(p, "supplier.shipments.view", { supplierCompanyId: order.supplierId })) {
    return "supplier";
  }
  if (!order.deletedAt && !isBuyerCartDraft(order) && can(p, "admin.shipments.view")) return "staff";
  return null;
}

export function canReadShipment(ctx: Caller, order: OrderAccessRow): boolean {
  return shipmentReadVia(ctx, order) !== null;
}

/** BSHP-03: shipments of the buyer company's orders. */
export function buyerShipmentsWhere(buyerCompanyId: string): Prisma.ShipmentWhereInput {
  return { order: buyerOrdersWhere(buyerCompanyId) };
}

/** SSHP-01: shipments of the supplier's orders. */
export function supplierShipmentsWhere(supplierId: string): Prisma.ShipmentWhereInput {
  return { order: supplierOrdersWhere(supplierId) };
}

/** ASHP-01: every shipment of a live order. */
export function staffShipmentsWhere(): Prisma.ShipmentWhereInput {
  return { order: staffOrdersWhere() };
}
