// ADR-010 item 9 (order-access, document part): order and shipment documents (`documents.owner_type` `order` /
// `shipment`). Readers are the readers of the order (a shipment document resolves through its shipment's order):
// both parties and staff with `admin.orders.view`. B-85 (FF_ORDER_DOCUMENT_LOCKS) off: every non-deleted document is
// listed and the newest version of each replacement chain is marked current (ORD-11 / SORD-11, ROLES "M4 endpoint
// keys" row 12). Supplier-company documents (verification, M1) keep their own rule in uploads.ts.
import type { DbOrTx, Prisma } from "@tenzen/db";
import type { Principal } from "@tenzen/shared";
import { orderAccessSelect, orderReadVia, type OrderAccessRow, type OrderReadVia } from "./order";

type Caller = { principal: Principal };

/** The document columns the resolver reads. */
export interface OrderDocumentAccessRow {
  ownerType: string;
  ownerId: string;
  deletedAt: Date | null;
}

export const ORDER_DOCUMENT_OWNER_TYPES = ["order", "shipment"] as const;

/** The order a document of an order or a shipment belongs to (unlocked read of an immutable parent), or null. */
export async function documentOrder(db: DbOrTx, d: OrderDocumentAccessRow): Promise<OrderAccessRow | null> {
  if (d.deletedAt) return null;
  if (d.ownerType === "order") return db.order.findFirst({ where: { id: d.ownerId }, select: orderAccessSelect });
  if (d.ownerType === "shipment") {
    const s = await db.shipment.findFirst({ where: { id: d.ownerId }, select: { order: { select: orderAccessSelect } } });
    return s?.order ?? null;
  }
  return null;
}

/** How the caller may read this order or shipment document, or null (404). */
export async function orderDocumentReadVia(db: DbOrTx, ctx: Caller, d: OrderDocumentAccessRow): Promise<OrderReadVia | null> {
  const order = await documentOrder(db, d);
  return order ? orderReadVia(ctx, order) : null;
}

/** ORD-11 / SORD-11 / ORD-12: the live documents of an order and of its shipments. */
export function orderDocumentsWhere(orderId: string, shipmentIds: readonly string[]): Prisma.DocumentWhereInput {
  return {
    deletedAt: null,
    OR: [
      { ownerType: "order", ownerId: orderId },
      ...(shipmentIds.length ? [{ ownerType: "shipment" as const, ownerId: { in: [...shipmentIds] } }] : []),
    ],
  };
}

/**
 * B-85 off-behaviour: the documents marked current are the ones no other listed (non-deleted) document supersedes,
 * i.e. the newest version of each replacement chain.
 */
export function currentDocumentIds(docs: readonly { id: string; supersedesId: string | null }[]): Set<string> {
  const superseded = new Set(docs.map((d) => d.supersedesId).filter((x): x is string => !!x));
  return new Set(docs.filter((d) => !superseded.has(d.id)).map((d) => d.id));
}
