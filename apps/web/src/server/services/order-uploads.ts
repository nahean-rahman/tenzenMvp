// Upload checks and attach for the M4 order purposes written by T4-16 / T4-17 (UPL-01/02 make the file; these endpoints
// attach it): ORD-08 `delivery_photo`, ORD-10 / SORD-12 / SORD-05 `order_message_attachment`, SORD-08 / SORD-06
// `order_document`, SSHP-07 `shipment_document`, ASHP-05 / ASHP-06 staff `delivery_evidence` (attached to the shipment)
// (ADR-009 item 4, BR-FILE-02/03, scope §6 S10). The rule: the caller's OWN upload of exactly that
// purpose, not deleted, in status `ready` (else 422 `invalid_upload` on that field), not attached elsewhere (else 409
// `upload_in_use`). Size and type limits (BR-FILE-02: 20 MB documents, images 10 MB, BR-FILE-03 types) are enforced at
// UPL-01 / UPL-02 for the purpose (PURPOSE_RULES), so a `ready` file of the purpose already passed them.
//
// The attach runs inside the write transaction as a conditional update (`status = ready AND attached_id IS NULL`), so a
// lost race is 409 and nothing else of the write commits. Reads go through UPL-05 (`order-access/files.ts`).
import type { DbOrTx } from "@tenzen/db";
import { conflict, validationFailed } from "../http/errors";
import type { OrderFilePurpose } from "./order-access";

/** `file_objects.attached_type` per purpose (order-access ORDER_FILE_ATTACHED_TYPES binds UPL-05 to the same values). */
export const ORDER_UPLOAD_ATTACH_TYPE = {
  order_document: "Document",
  shipment_document: "Document",
  delivery_photo: "Order",
  order_message_attachment: "Message",
  delivery_evidence: "Shipment",
} as const satisfies Partial<Record<OrderFilePurpose, string>>;

export type WritableOrderPurpose = keyof typeof ORDER_UPLOAD_ATTACH_TYPE;

const HINT: Record<WritableOrderPurpose, string> = {
  order_document: "Upload the document again (PDF, JPG or PNG up to 20 MB) and use the new upload.",
  shipment_document: "Upload the document again (PDF, JPG or PNG up to 20 MB) and use the new upload.",
  delivery_photo: "Upload the photo again (JPG, PNG or WEBP) and use the new upload.",
  order_message_attachment: "Attach your own completed PDF, JPG or XLSX file.",
  delivery_evidence: "Upload the evidence again (PDF, JPG or PNG) and use the new upload.",
};

export const uploadInUse = () => conflict("upload_in_use", "A file is already attached elsewhere.");

export interface CheckedUpload {
  id: string;
  originalName: string | null;
  mime: string;
  sizeBytes: number;
}

/**
 * Before the write: every id is the caller's own upload of `purpose`, live and `ready`. `field` names the request
 * field (`uploadId`, `photoUploadId`, `attachmentUploadIds`); arrays get `field.index` paths.
 */
export async function assertOrderUploads(
  db: DbOrTx,
  ownerId: string,
  purpose: WritableOrderPurpose,
  ids: readonly string[],
  field: string,
  indexed = false,
): Promise<CheckedUpload[]> {
  if (!ids.length) return [];
  const files = await db.fileObject.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, ownerId: true, purpose: true, status: true, deletedAt: true, attachedId: true, originalName: true, mime: true, sizeBytes: true },
  });
  const byId = new Map(files.map((f) => [f.id, f]));
  const invalid = (i: number) =>
    validationFailed([{ path: indexed ? `${field}.${i}` : field, code: "invalid_upload", message: HINT[purpose] }]);
  ids.forEach((id, i) => {
    const f = byId.get(id);
    if (!f || f.deletedAt || f.ownerId !== ownerId || f.purpose !== purpose) throw invalid(i);
  });
  ids.forEach((id) => {
    const f = byId.get(id)!;
    if (f.status === "attached" || f.attachedId) throw uploadInUse();
  });
  ids.forEach((id, i) => {
    if (byId.get(id)!.status !== "ready") throw invalid(i);
  });
  return ids.map((id) => {
    const f = byId.get(id)!;
    return { id: f.id, originalName: f.originalName, mime: f.mime, sizeBytes: f.sizeBytes };
  });
}

/** Inside the write transaction: attaches the uploads to the entity; a file attached meanwhile is 409. */
export async function attachOrderUploads(
  tx: DbOrTx,
  ownerId: string,
  purpose: WritableOrderPurpose,
  ids: readonly string[],
  entityId: string,
): Promise<void> {
  if (!ids.length) return;
  const r = await tx.fileObject.updateMany({
    where: { id: { in: [...ids] }, ownerId, purpose, status: "ready", attachedId: null, deletedAt: null },
    data: { status: "attached", attachedType: ORDER_UPLOAD_ATTACH_TYPE[purpose], attachedId: entityId },
  });
  if (r.count !== ids.length) throw uploadInUse();
}
