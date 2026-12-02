// ADR-010 item 9 "UPL-05 binding" (ADR-009 item 2 pattern; ADR-009 item 3 as amended by T4-07): the attached-entity
// path of UPL-05 for the five M4 order purposes. uploads.ts `attachedEntityReadVia` delegates every one of them here.
// A file passes only when its purpose, its `attached_type` and the entity row all match and the file is listed on the
// entity; anything else is null, which UPL-05 answers with 404 (no audit row).
//
// | Purpose                    | attached_type | Entity row must be                                             | Readers                       |
// |----------------------------|---------------|----------------------------------------------------------------|-------------------------------|
// | `order_document`           | Document      | owner_type = order, file_object_id = file, not deleted         | readers of the order          |
// | `shipment_document`        | Document      | owner_type = shipment, file_object_id = file, not deleted      | readers of the shipment's order |
// | `delivery_photo`           | Order         | orders.delivery_photo_file_id = file                           | readers of the order          |
// | `order_message_attachment` | Message       | thread_type = order, not deleted, file in attachment_file_ids  | readers of the order          |
// | `delivery_evidence`        | Shipment      | file in shipments.delivery_evidence_file_ids, or in the        | staff with admin.shipments.view only |
// |                            |               | evidence_file_ids of one of that shipment's incidents (ASHP-06) |                               |
//
// The company ownership path (a teammate of the uploader) is uploads.ts `ownershipWhere` with the purposes' view keys
// (PURPOSE_RULES `view`); `delivery_evidence` has no company path (staff uploads carry no company).
import type { DbOrTx } from "@tenzen/db";
import { can, type Principal, type UploadPurpose } from "@tenzen/shared";
import { orderDocumentReadVia } from "./document";
import { orderMessageReadVia } from "./message";
import { orderAccessSelect, orderReadVia, type OrderReadVia } from "./order";

type Caller = { principal: Principal };

/** The five M4 order purposes and the one `attached_type` each may carry. */
export const ORDER_FILE_ATTACHED_TYPES = {
  order_document: "Document",
  shipment_document: "Document",
  delivery_photo: "Order",
  order_message_attachment: "Message",
  delivery_evidence: "Shipment",
} as const satisfies Partial<Record<UploadPurpose, string>>;

export type OrderFilePurpose = keyof typeof ORDER_FILE_ATTACHED_TYPES;
export const ORDER_FILE_PURPOSES = Object.keys(ORDER_FILE_ATTACHED_TYPES) as OrderFilePurpose[];

export const isOrderFilePurpose = (p: string | null | undefined): p is OrderFilePurpose =>
  !!p && Object.prototype.hasOwnProperty.call(ORDER_FILE_ATTACHED_TYPES, p);

/** The file columns the resolver reads. */
export interface OrderFileRow {
  id: string;
  purpose: string | null;
  attachedType: string | null;
  attachedId: string | null;
}

/** ADR-009 item 6 `metadata.via` for the entity path. */
const viaOf = (v: OrderReadVia | null): "entity" | "staff" | null => (v === null ? null : v === "staff" ? "staff" : "entity");

/**
 * UPL-05 attached-entity path for an order purpose: `entity` (a buyer or supplier reader of the order), `staff`, or
 * null (404). Files of any other purpose return null here.
 */
export async function orderFileReadVia(db: DbOrTx, ctx: Caller, f: OrderFileRow): Promise<"entity" | "staff" | null> {
  if (!f.attachedId || !isOrderFilePurpose(f.purpose)) return null;
  if (f.attachedType !== ORDER_FILE_ATTACHED_TYPES[f.purpose]) return null;
  switch (f.purpose) {
    case "order_document":
    case "shipment_document": {
      const d = await db.document.findFirst({
        where: {
          id: f.attachedId,
          fileObjectId: f.id,
          ownerType: f.purpose === "order_document" ? "order" : "shipment",
          deletedAt: null,
        },
        select: { ownerType: true, ownerId: true, deletedAt: true },
      });
      return d ? viaOf(await orderDocumentReadVia(db, ctx, d)) : null;
    }
    case "delivery_photo": {
      const o = await db.order.findFirst({
        where: { id: f.attachedId, deliveryPhotoFileId: f.id },
        select: orderAccessSelect,
      });
      return o ? viaOf(orderReadVia(ctx, o)) : null;
    }
    case "order_message_attachment": {
      const m = await db.message.findFirst({
        where: { id: f.attachedId, threadType: "order", deletedAt: null, attachmentFileIds: { has: f.id } },
        select: { threadType: true, threadId: true, isInternal: true, deletedAt: true },
      });
      if (!m) return null;
      const o = await db.order.findFirst({ where: { id: m.threadId }, select: orderAccessSelect });
      return o ? viaOf(orderMessageReadVia(ctx, o, m)) : null;
    }
    case "delivery_evidence": {
      // Staff-only (ADR-010 sign-off point 3): never a buyer or supplier reader, whatever their order rights. Listed on
      // the shipment by ASHP-05 (mark delivered) or by an ASHP-06 incident of that shipment (ADR-010 item 9 amendment,
      // FF_SHIPMENT_INCIDENTS on).
      const s = await db.shipment.findFirst({
        where: {
          id: f.attachedId,
          order: { deletedAt: null },
          OR: [{ deliveryEvidenceFileIds: { has: f.id } }, { incidents: { some: { evidenceFileIds: { has: f.id } } } }],
        },
        select: { id: true },
      });
      return s && can(ctx.principal, "admin.shipments.view") ? "staff" : null;
    }
  }
}
